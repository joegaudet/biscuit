# frozen_string_literal: true

require "socket"

RSpec.describe Biscuit::Transport do
  include_context "with a stub server"

  def unavailable(operation, times)
    times.times { stub.answer(operation, status: 503, body: "busy", headers: { "content-type" => "text/plain" }) }
  end

  # A port with no server.
  def closed_port
    server = TCPServer.new("127.0.0.1", 0)
    server.addr[1].tap { server.close }
  end

  it "sends a read again, with a longer wait each time" do
    unavailable(:listConnectors, 2)
    expect(client.connectors.list.size).to eq(1)
    expect(stub.requests.size).to eq(3)
    expect(sleeps.size).to eq(2)
    expect(sleeps[0]).to be_between(0.125, 0.25)
    expect(sleeps[1]).to be_between(0.25, 0.5)
  end

  it "stops after the number of retries" do
    unavailable(:listConnectors, 3)
    expect { client.connectors.list }.to raise_error(Biscuit::ServerError) { |error| expect(error.status).to eq(503) }
    expect(stub.requests.size).to eq(3)
  end

  it "sends a query again: a query is a read" do
    unavailable(:query, 1)
    expect(client.query({ "type" => "issue" })).to include("records")
    expect(stub.requests.size).to eq(2)
  end

  it "waits for the Retry-After of a 429 on a read" do
    stub.problem(:getAction, "RATE_LIMITED", headers: { "retry-after" => "2" })
    client.actions.get("github.issues.list")
    expect(sleeps).to eq([2.0])
  end

  it "does not wait for a Retry-After that is longer than the longest wait" do
    stub.problem(:getAction, "RATE_LIMITED", headers: { "retry-after" => "600" })
    expect { client.actions.get("github.issues.list") }.to raise_error(Biscuit::RateLimitedError)
    expect(sleeps).to be_empty
  end

  it "does not send a read again for a final answer" do
    stub.problem(:getAction, "REFUSED")
    expect { client.actions.get("github.issues.list") }.to raise_error(Biscuit::RefusedError)
    expect(stub.requests.size).to eq(1)
  end

  it "never sends a run again" do
    unavailable(:runAction, 1)
    expect { client.actions.run("github.issues.create", { "title" => "Bug" }) }.to raise_error(Biscuit::ServerError)
    expect(stub.requests.size).to eq(1)
    expect(sleeps).to be_empty
  end

  it "never sends a run again after a rate limit or a timeout" do
    stub.problem(:runAction, "RATE_LIMITED", headers: { "retry-after" => "1" })
    expect { client.actions.run("github.issues.create") }.to raise_error(Biscuit::RateLimitedError)
    stub.answer(:runAction, status: 200, body: fixture(:runAction, 200), delay: 0.5)
    slow = Biscuit::Client.new(base_url: stub.base_url, read_timeout: 0.1, sleeper: ->(s) { sleeps << s })
    expect { slow.actions.run("github.issues.create") }.to raise_error(Biscuit::TimeoutError)
    expect(stub.requests.size).to eq(2)
    expect(sleeps).to be_empty
  end

  {
    approveApproval: ->(c) { c.approvals.approve("apr_1") },
    rejectApproval: ->(c) { c.approvals.reject("apr_1") },
    startConnection: ->(c) { c.connections.start("github") },
    createConnectionWithToken: ->(c) { c.connections.create_with_token("linear", token: "lin_api_x") },
    removeConnection: ->(c) { c.connections.remove("con_1") }
  }.each do |operation, send|
    it "never sends #{operation} again" do
      unavailable(operation, 1)
      expect { send.call(client) }.to raise_error(Biscuit::ServerError)
      expect(stub.requests.size).to eq(1)
    end
  end

  it "marks only the reads as safe to send again" do
    again = Biscuit::Operations::TABLE.values.select(&:retry)
    expect(again.map(&:verb).uniq).to contain_exactly(:get, :post)
    expect(again.select { |o| o.verb == :post }.map(&:id)).to eq([:query])
    expect(Biscuit::Operations::TABLE.values.select { |o| o.verb == :get }).to all(have_attributes(retry: true))
  end

  it "gives a timeout error after the retries of a slow read" do
    3.times { stub.answer(:health, status: 200, body: { "status" => "ok" }, delay: 0.4) }
    slow = Biscuit::Client.new(base_url: stub.base_url, read_timeout: 0.1, sleeper: ->(s) { sleeps << s })
    expect { slow.health }.to raise_error(Biscuit::TimeoutError, /no answer in time \(health\)/)
    expect(sleeps.size).to eq(2)
  end

  it "gives a connection error when no server listens" do
    down = Biscuit::Client.new(base_url: "http://127.0.0.1:#{closed_port}/biscuit", retries: 1, sleeper: ->(s) { sleeps << s })
    expect { down.health }.to raise_error(Biscuit::ConnectionError) { |error|
      expect(error).not_to be_a(Biscuit::TimeoutError)
    }
    expect(sleeps.size).to eq(1)
  end

  it "sends no request again when retries is 0" do
    unavailable(:health, 1)
    once = Biscuit::Client.new(base_url: stub.base_url, retries: 0)
    expect { once.health }.to raise_error(Biscuit::ServerError)
    expect(stub.requests.size).to eq(1)
  end
end
