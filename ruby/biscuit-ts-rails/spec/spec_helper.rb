# frozen_string_literal: true

require "biscuit"
require_relative "support/open_api"
require_relative "support/stub_server"

# A secret for the specs only.
SPEC_SECRET = "spec-secret-spec-secret-spec-secret-0123"

RSpec.configure do |config|
  config.disable_monkey_patching!
  config.expect_with(:rspec) { |c| c.syntax = :expect }

  config.add_setting :stub
  config.before(:suite) { config.stub = StubServer.new }
  config.after(:suite) { config.stub.stop }
  config.before do
    RSpec.configuration.stub.reset
    Biscuit.reset!
  end
end

# The stub server, and a client of it. `sleeps` holds each wait between two tries.
RSpec.shared_context "with a stub server" do
  let(:stub) { RSpec.configuration.stub }
  let(:sleeps) { [] }
  let(:token) { Biscuit::Token.new(secret: SPEC_SECRET) }
  let(:client) do
    Biscuit::Client.new(base_url: stub.base_url, auth: token.auth(tenant: "acme", user_id: "42"),
                        sleeper: ->(seconds) { sleeps << seconds })
  end

  def fixture(operation, status) = OpenApi.fixtures.dig("responses", operation.to_s, status.to_s)
end
