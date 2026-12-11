# frozen_string_literal: true

RSpec.describe Biscuit::Client do
  include_context "with a stub server"

  let(:ref) { { connector: "github", type: "issue", id: "a/b#12" } }

  it "reads the health and the OpenAPI document" do
    expect(client.health).to eq("status" => "ok")
    expect(client.openapi).to include("openapi" => "3.1.0")
    expect(stub.requests.map { |r| [r.verb, r.path] }).to eq([%w[GET /biscuit/health], %w[GET /biscuit/openapi.json]])
  end

  it "lists the connectors" do
    expect(client.connectors.list).to eq(fixture(:listConnectors, 200)["connectors"])
  end

  it "gives the native types of each connector" do
    types = client.connectors.list.first.fetch("nativeTypes")
    expect(types).to include({ "name" => "pull_request", "title" => "Pull request", "shared" => "work-item" })
    expect(types).to include({ "name" => "label", "title" => "Label" })
  end

  describe "actions" do
    it "lists one page with the filters in the query" do
      page = client.actions.list(connector: "github", risk: "write", search: "create issue", limit: 10, cursor: "c 1")
      expect(page).to include("total" => 2)
      expect(stub.last.query).to eq("connector=github&risk=write&search=create+issue&limit=10&cursor=c+1")
    end

    it "sends no query when there is no filter" do
      client.actions.list
      expect(stub.last.query).to be_nil
    end

    it "walks each page" do
      first, second = fixture(:listActions, 200)["actions"]
      stub.answer(:listActions, status: 200, body: { "actions" => [first], "total" => 2, "cursor" => "p2" })
      stub.answer(:listActions, status: 200, body: { "actions" => [second], "total" => 2 })
      expect(client.actions.all(connector: "github").map { |a| a["name"] }).to eq(%w[github.issues.create github.issues.list])
      expect(stub.requests.map(&:query)).to eq(%w[connector=github connector=github&cursor=p2])
    end

    it "gets one action" do
      expect(client.actions.get("github.issues.create")).to include("risk" => "write")
      expect(stub.last.path).to eq("/biscuit/actions/github.issues.create")
    end

    it "runs an action and gives a done result" do
      result = client.actions.run("github.issues.create", { "repo" => "a/b", "title" => "Bug" }, connection_id: "con_1")
      expect(result).to be_a(Biscuit::Run::Done).and be_done
      expect(result.output).to eq("number" => 12)
      expect(result.rate_limit).to include("remaining" => 4999)
      expect(stub.last.json).to eq("input" => { "repo" => "a/b", "title" => "Bug" }, "connectionId" => "con_1")
      expect(stub.last.headers["content-type"]).to eq("application/json")
    end

    it "gives a pending result for a 202" do
      stub.answer(:runAction, status: 202, body: fixture(:runAction, 202))
      result = client.actions.run("github.issues.create")
      expect(result).to be_a(Biscuit::Run::Pending).and be_pending
      expect(result.approval).to include("id" => "apr_1", "state" => "pending")
      expect(stub.last.json).to eq({})
    end

    it "matches a result by pattern" do
      text = case client.actions.run("github.issues.create")
             in Biscuit::Run::Done(output:) then "done #{output["number"]}"
             in Biscuit::Run::Pending then "pending"
             end
      expect(text).to eq("done 12")
    end

    it "refuses an answer with no known status" do
      stub.answer(:runAction, status: 200, body: { "status" => "later" })
      expect { client.actions.run("github.issues.create") }.to raise_error(Biscuit::InvalidResponseError)
    end
  end

  it "queries the mirror" do
    page = client.query({ "type" => "issue", "where" => { "state" => "open" }, "limit" => 5 })
    expect(page).to include("cursor" => "next-1")
    expect(page["records"].first).to include("id" => "a/b#12")
    expect(stub.last.json).to eq("type" => "issue", "where" => { "state" => "open" }, "limit" => 5)
  end

  describe "records" do
    it "gets a record, with each path part encoded" do
      expect(client.records.get(ref)).to include("title" => "Bug")
      expect(stub.last.path).to eq("/biscuit/records/github/issue/a%2Fb%2312")
    end

    it "takes a ref with string keys" do
      client.records.get("connector" => "github", "type" => "issue", "id" => "1")
      expect(stub.last.path).to eq("/biscuit/records/github/issue/1")
    end

    it "gives nil for a record that is not there" do
      stub.problem(:getRecord, "NOT_FOUND")
      expect(client.records.get(ref)).to be_nil
    end

    it "refuses a ref with a missing part" do
      expect { client.records.get(connector: "github", type: "issue") }.to raise_error(ArgumentError, /no id/)
    end

    it "lists the links of a record" do
      expect(client.records.links(ref).first).to include("relation" => "mentions")
      expect(stub.last.path).to eq("/biscuit/records/github/issue/a%2Fb%2312/links")
    end
  end

  describe "approvals" do
    it "lists the approvals of a state" do
      expect(client.approvals.list(state: "pending").size).to eq(1)
      expect(stub.last.query).to eq("state=pending")
    end

    it "gets, approves and rejects" do
      expect(client.approvals.get("apr_1")).to include("state" => "pending")
      expect(client.approvals.approve("apr_1")).to include("state" => "approved")
      expect(stub.last.body).to be_nil
      expect(client.approvals.reject("apr_1", "Not now.")).to include("state" => "rejected")
      expect(stub.last.json).to eq("reason" => "Not now.")
      expect(stub.requests.map(&:path).uniq).to eq(%w[/biscuit/approvals/apr_1 /biscuit/approvals/apr_1/approve
                                                      /biscuit/approvals/apr_1/reject])
    end

    it "rejects with no reason" do
      client.approvals.reject("apr_1")
      expect(stub.last.json).to eq({})
    end
  end

  describe "connections" do
    it "lists and gets" do
      expect(client.connections.list(connector: "github").first).to include("id" => "con_1")
      expect(stub.last.query).to eq("connector=github")
      expect(client.connections.get("con_1")).to include("connection", "sync")
    end

    it "starts an OAuth flow" do
      expect(client.connections.start("github", kind: "user")).to eq(fixture(:startConnection, 200))
      expect(stub.last.json).to eq("kind" => "user")
    end

    it "sends the settings of the connection, and no key without them" do
      client.connections.start("github", settings: { "baseUrl" => "https://ghe.example.com" })
      expect(stub.last.json).to eq("settings" => { "baseUrl" => "https://ghe.example.com" })
      client.connections.create_with_token("linear", token: "lin_api_x", settings: { "baseUrl" => "https://l.example.com" })
      expect(stub.last.json).to eq("token" => "lin_api_x", "settings" => { "baseUrl" => "https://l.example.com" })
      client.connections.create_with_token("linear", token: "lin_api_x")
      expect(stub.last.json).to eq("token" => "lin_api_x")
    end

    it "raises when the server refuses the settings" do
      stub.problem(:startConnection, "FORBIDDEN")
      expect { client.connections.start("github", settings: { "baseUrl" => "https://ghe.example.com" }) }
        .to raise_error(Biscuit::ForbiddenError) { |error| expect(error.status).to eq(403) }
    end

    it "gives the callback URL and does not fetch it" do
      expect(client.connections.callback_url("github")).to eq("#{stub.base_url}/connections/github/callback")
      expect(stub.requests).to be_empty
    end

    it "makes a connection from a token" do
      made = client.connections.create_with_token("linear", token: "lin_api_x", kind: "install", extra: { "team" => "T1" })
      expect(made).to include("id" => "con_2")
      expect(stub.last.json).to eq("token" => "lin_api_x", "kind" => "install", "extra" => { "team" => "T1" })
    end

    it "removes a connection" do
      expect(client.connections.remove("con_1")).to be_nil
      expect([stub.last.verb, stub.last.path]).to eq(%w[DELETE /biscuit/connections/con_1])
    end
  end

  it "refuses an empty path part" do
    expect { client.actions.get("") }.to raise_error(ArgumentError)
    expect(stub.requests).to be_empty
  end

  it "takes a base URL with a slash at the end" do
    described_class.new(base_url: "#{stub.base_url}/").health
    expect(stub.last.path).to eq("/biscuit/health")
  end

  it "refuses a base URL that is not http, or that holds a password" do
    ["", "app.example.com/biscuit", "ftp://app.example.com", "https://user:pw@app.example.com/biscuit"].each do |url|
      expect { described_class.new(base_url: url) }.to raise_error(Biscuit::ConfigurationError)
    end
  end

  it "refuses an unknown option" do
    expect { described_class.new(base_url: stub.base_url, timeout: 3) }.to raise_error(ArgumentError, /timeout/)
  end
end
