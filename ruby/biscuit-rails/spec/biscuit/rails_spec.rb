# frozen_string_literal: true

require "rack/mock"
require_relative "../support/app"

RSpec.describe Biscuit::Rails do
  include_context "with a stub server"

  before do
    Biscuit.config.merge!(Rails.application.config.biscuit)
    Biscuit.config.base_url = stub.base_url
  end

  def post(action, headers = {}, params = {})
    env = Rack::MockRequest.env_for("/", method: "POST", params: params,
                                         **headers.transform_keys { |name| "HTTP_#{name.upcase.tr("-", "_")}" })
    status, _, body = IssuesController.action(action).call(env)
    [status, JSON.parse(body.each.to_a.join)]
  end

  def caller_of(request) = token.verify(request.headers["authorization"].split.last)

  describe "the Railtie" do
    it "gives the app config.biscuit and copies it after the initializers" do
      expect(BOOT_CONFIG).to have_attributes(base_url: "http://127.0.0.1:9/biscuit", secret: SPEC_SECRET,
                                             read_timeout: 12, retries: 1, audience: "biscuit", token_ttl: 60)
    end

    it "refuses an option that it does not know" do
      expect { Biscuit.config.merge!(base_uri: "x") }.to raise_error(Biscuit::ConfigurationError, /base_uri/)
    end
  end

  describe "Biscuit.client" do
    it "gives a client for a tenant and a user, with the timeouts of the configuration" do
      client = Biscuit.client(tenant: "acme", user_id: 7)
      expect(client.base_url).to eq(stub.base_url)
      client.health
      expect(caller_of(stub.last)).to include("tenant" => "acme", "sub" => "7")
    end

    it "gives a client with the auth of the configuration" do
      Biscuit.config.auth = ->(_request) { { "x-api-key" => "k" } }
      Biscuit.client.health
      expect(stub.last.headers).to include("x-api-key" => "k")
      expect(stub.last.headers).not_to have_key("authorization")
    end

    it "takes an auth callable for one client" do
      Biscuit.client(auth: ->(_request) { { "x-one" => "1" } }).health
      expect(stub.last.headers).to include("x-one" => "1")
      expect { Biscuit.client(tenant: "acme", auth: ->(_request) { {} }) }.to raise_error(ArgumentError)
    end

    it "needs a base URL, and a secret for a tenant" do
      Biscuit.config.secret = nil
      expect { Biscuit.client(tenant: "acme") }.to raise_error(Biscuit::ConfigurationError, /secret/)
      Biscuit.config.base_url = nil
      expect { Biscuit.client }.to raise_error(Biscuit::ConfigurationError, /base_url/)
    end

    it "passes the client options of the configuration to the transport" do
      Biscuit.config.retries = 0
      stub.answer(:health, status: 503)
      expect { Biscuit.client.health }.to raise_error(Biscuit::ServerError)
      expect(stub.requests.size).to eq(1)
    end
  end

  describe "the controller concern" do
    it "runs an action as the current user, in the tenant of the user" do
      status, body = post(:create, { "x-user" => "42", "x-org" => "acme" }, { title: "Bug" })
      expect([status, body]).to eq([200, { "status" => "done", "output" => { "number" => 12 }, "approval" => nil }])
      expect(caller_of(stub.last)).to include("tenant" => "acme", "sub" => "42")
      expect(stub.last.json).to eq("input" => { "title" => "Bug" })
    end

    it "gives the pending approval of a run" do
      stub.answer(:runAction, status: 202, body: fixture(:runAction, 202))
      expect(post(:create, { "x-user" => "42", "x-org" => "acme" }).last).to include("status" => "pending", "approval" => "apr_1")
    end

    it "gives a client for a tenant with no user" do
      post(:tenant)
      expect(caller_of(stub.last)).to include("tenant" => "acme")
      expect(caller_of(stub.last)).not_to have_key("sub")
    end

    it "raises when the user has no tenant, and sends nothing" do
      expect { post(:create, { "x-user" => "42" }) }.to raise_error(Biscuit::ConfigurationError, /tenant/)
      expect(stub.requests).to be_empty
    end

    it "raises with no tenant_of and no tenant" do
      Biscuit.config.tenant_of = nil
      expect { post(:create, { "x-user" => "42", "x-org" => "acme" }) }.to raise_error(Biscuit::ConfigurationError)
    end

    it "keeps the helpers private, so that no route reaches them" do
      expect(IssuesController.action_methods).to contain_exactly("create", "tenant")
    end
  end
end
