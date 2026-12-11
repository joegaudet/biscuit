# frozen_string_literal: true

# The client against packages/server/openapi.json, the source of truth of the API.
RSpec.describe "The OpenAPI contract" do # rubocop:disable RSpec/DescribeClass
  include_context "with a stub server"

  # One call of each client method, with arguments that fill each field of the request.
  calls = {
    health: lambda(&:health),
    openapi: lambda(&:openapi),
    listConnectors: ->(c) { c.connectors.list },
    listActions: ->(c) { c.actions.list(connector: "github", risk: "write", search: "issue", limit: 10, cursor: "c1") },
    getAction: ->(c) { c.actions.get("github.issues.create") },
    runAction: ->(c) { c.actions.run("github.issues.create", { "title" => "Bug" }, connection_id: "con_1") },
    query: lambda { |c|
      c.query({ "connectors" => ["github"], "type" => "work-item", "shared" => true, "where" => { "state" => "open" },
                "search" => "bug", "ids" => ["a/b#12"], "updatedSince" => "2026-12-01T00:00:00.000Z", "limit" => 5,
                "linkedTo" => { "connector" => "linear", "type" => "issue", "id" => "LIN-7" },
                "cursor" => "c1", "order" => "updated-desc" })
    },
    getRecord: ->(c) { c.records.get(connector: "github", type: "issue", id: "a/b#12") },
    getRecordLinks: ->(c) { c.records.links(connector: "github", type: "issue", id: "a/b#12") },
    listApprovals: ->(c) { c.approvals.list(state: "pending") },
    getApproval: ->(c) { c.approvals.get("apr_1") },
    approveApproval: ->(c) { c.approvals.approve("apr_1") },
    rejectApproval: ->(c) { c.approvals.reject("apr_1", "Not now.") },
    listConnections: ->(c) { c.connections.list(connector: "github") },
    getConnection: ->(c) { c.connections.get("con_1") },
    removeConnection: ->(c) { c.connections.remove("con_1") },
    startConnection: ->(c) { c.connections.start("github", kind: "user", settings: { "baseUrl" => "https://ghe.example.com" }) },
    createConnectionWithToken: lambda { |c|
      c.connections.create_with_token("linear", token: "lin_api_x", kind: "install", extra: { "team" => "T1" },
                                                settings: { "baseUrl" => "https://linear.example.com" })
    }
  }

  it "has each operation of the document in the table of the client, or in the list of routes it does not call" do
    known = Biscuit::Operations::TABLE.keys + Biscuit::Operations::NOT_CALLED.keys
    expect(known.map(&:to_s)).to match_array(OpenApi.routes.map(&:id))
    expect(Biscuit::Operations::NOT_CALLED.keys).to contain_exactly(:completeConnection, :receiveWebhook)
  end

  it "has the verb and the path of the document for each operation" do
    Biscuit::Operations::TABLE.each_value do |operation|
      route = OpenApi.route(operation.id)
      expect([operation.verb.to_s, operation.path]).to eq([route.verb, route.path]), operation.id.to_s
    end
  end

  it "has a client method for each operation, and a call of it in this spec" do
    expect(calls.keys).to match_array(Biscuit::Operations::TABLE.keys)
    Biscuit::Operations::TABLE.each_value do |operation|
      *groups, name = operation.client_method.split(".")
      owner = groups.reduce(client) { |object, group| object.public_send(group) }
      expect(owner).to respond_to(name), operation.client_method
    end
  end

  it "gives the callback URL of the document for the route that the browser calls" do
    route = OpenApi.route(:completeConnection)
    path = client.connections.callback_url("github").delete_prefix(stub.base_url)
    expect(path).to match(route.pattern)
  end

  calls.each do |id, call|
    describe id.to_s do
      let(:route) { OpenApi.route(id) }

      it "sends the request that the document describes" do
        call.call(client)
        seen = stub.last
        expect(seen.operation).to eq(id.to_s)
        expect(seen.verb.downcase).to eq(route.verb)
        expect(URI.decode_www_form(seen.query.to_s).map(&:first) - route.query_names).to be_empty
        if route.request_schema && seen.body
          expect(seen.headers["content-type"]).to eq("application/json")
          expect(OpenApi.issues(route.request_schema, seen.json)).to be_empty
        else
          expect(seen.body).to be_nil
        end
      end

      it "has a valid fixture for each status of the document" do
        expect(OpenApi.fixtures.fetch("responses").fetch(id.to_s).keys).to match_array(route.statuses)
        route.statuses.each do |status|
          body = fixture(id, status)
          schema = route.response_schema(status)
          schema ? expect(OpenApi.issues(schema, body)).to(be_empty) : expect(body).to(be_nil)
        end
      end
    end
  end

  it "sends each field that the document names in a query or a body" do
    calls.each_value { |call| call.call(client) }
    stub.requests.each do |seen|
      route = OpenApi.route(seen.operation)
      expect(URI.decode_www_form(seen.query.to_s).map(&:first)).to match_array(route.query_names), seen.operation
      next unless route.request_schema

      expect(seen.json.keys).to match_array(route.request_schema.fetch("properties").keys), seen.operation
    end
  end

  it "has a valid problem fixture for each problem code, with the status of the document" do
    table = OpenApi.document.fetch("x-biscuit-problems")
    problems = OpenApi.fixtures.fetch("problems")
    expect(problems.keys).to match_array(table.keys)
    problems.each do |code, problem|
      expect(OpenApi.issues(OpenApi.schema("Problem"), problem)).to be_empty, code
      expect(problem.slice("code", "status", "title")).to eq("code" => code, **table.fetch(code)), code
    end
  end

  it "finds a fixture that does not fit the schema" do
    broken = fixture(:getApproval, 200).merge("approval" => { "id" => 7 })
    expect(OpenApi.issues(OpenApi.route(:getApproval).response_schema(200), broken)).not_to be_empty
  end
end
