# frozen_string_literal: true

RSpec.describe "The caller of a request" do # rubocop:disable RSpec/DescribeClass
  include_context "with a stub server"

  it "sends a signed token for the tenant and the user" do
    client.connectors.list
    scheme, value = stub.last.headers["authorization"].split
    expect(scheme).to eq("Bearer")
    expect(token.verify(value)).to include("tenant" => "acme", "sub" => "42", "aud" => "biscuit")
  end

  it "signs a new token for each request" do
    now = Time.at(1_800_000_000)
    allow(Time).to receive(:now) { now += 1 }
    2.times { client.health }
    first, second = stub.requests.map { |r| r.headers["authorization"] }
    expect(first).not_to eq(second)
  end

  it "gives the request to the auth callable and sends its headers" do
    seen = []
    auth = lambda { |request|
      seen << request
      { "x-api-key" => "key-1", :"x-tenant" => "acme" }
    }
    Biscuit::Client.new(base_url: stub.base_url, auth: auth).actions.get("github.issues.list")
    expect(seen).to eq([Biscuit::Request.new(operation: :getAction, verb: "GET",
                                             url: "#{stub.base_url}/actions/github.issues.list")])
    expect(stub.last.headers).to include("x-api-key" => "key-1", "x-tenant" => "acme", "accept" => "application/json")
    expect(stub.last.headers).not_to have_key("authorization")
  end

  it "runs the auth callable again for each try" do
    calls = 0
    auth = ->(_request) { { "x-try" => (calls += 1).to_s } }
    stub.answer(:health, status: 503)
    Biscuit::Client.new(base_url: stub.base_url, auth: auth, sleeper: ->(_) {}).health
    expect(stub.requests.map { |r| r.headers["x-try"] }).to eq(%w[1 2])
  end

  it "sends the static headers, and the auth headers win" do
    auth = ->(_request) { { "x-one" => "auth" } }
    Biscuit::Client.new(base_url: stub.base_url, auth: auth, headers: { "x-one" => "static", "x-two" => "2" }).health
    expect(stub.last.headers).to include("x-one" => "auth", "x-two" => "2")
  end

  it "sends no authorization header with no auth" do
    Biscuit::Client.new(base_url: stub.base_url).health
    expect(stub.last.headers).not_to have_key("authorization")
  end

  it "refuses an auth callable that returns no Hash" do
    broken = Biscuit::Client.new(base_url: stub.base_url, auth: ->(_request) { "Bearer x" })
    expect { broken.health }.to raise_error(Biscuit::ConfigurationError)
    expect(stub.requests).to be_empty
  end

  describe "secrets" do
    let(:sent) do
      client.health
      stub.last.headers["authorization"].split.last
    end

    it "keeps the secret and the token out of inspect" do
      configuration = Biscuit::Configuration.new.tap { |c| c.secret = SPEC_SECRET }
      shown = [client, client.actions, token, configuration, token.auth(tenant: "acme")].map(&:inspect).join
      expect(shown).not_to include(SPEC_SECRET)
      expect(shown).not_to include(sent)
      expect(shown).not_to match(/Bearer/i)
    end

    it "keeps the token out of each error" do
      texts = []
      %w[UNAUTHENTICATED INTERNAL].each do |code|
        stub.problem(:runAction, code)
        client.actions.run("github.issues.create")
      rescue Biscuit::ApiError => e
        texts << e.message << e.inspect << e.full_message
      end
      texts << begin
        Biscuit::Client.new(base_url: "http://127.0.0.1:1/biscuit", retries: 0, auth: token.auth(tenant: "acme")).health
      rescue Biscuit::ConnectionError => e
        e.full_message
      end
      expect(texts.size).to eq(7)
      expect(texts.join).not_to match(/Bearer|eyJ|#{Regexp.escape(SPEC_SECRET)}/)
    end

    it "writes nothing to the output streams" do
      stub.problem(:runAction, "UPSTREAM")
      expect do
        client.health
        client.actions.run("github.issues.create")
      rescue Biscuit::UpstreamError
        nil
      end.not_to output.to_stdout_from_any_process
    end
  end
end
