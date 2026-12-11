# frozen_string_literal: true

require_relative "biscuit/version"
require_relative "biscuit/errors"
require_relative "biscuit/token"
require_relative "biscuit/run"
require_relative "biscuit/operations"
require_relative "biscuit/transport"
require_relative "biscuit/client"
require_relative "biscuit/configuration"

# A client of the Biscuit server (the Node web process). It runs no connector itself.
#
#   Biscuit.configure { |config| config.base_url = "https://app.example.com/biscuit" }
#   Biscuit.client(tenant: "acme", user_id: "42").actions.run("github.issues.create", { ... })
module Biscuit
  class << self
    def config = @config ||= Configuration.new

    def configure
      yield config
      config
    end

    # For tests: forget the configuration.
    def reset! = @config = nil

    # A client for one caller. With `tenant`, each request has a fresh signed token. With `auth`,
    # each request has the headers of your callable. With neither, `config.auth` is used.
    def client(tenant: nil, user_id: nil, claims: nil, auth: nil)
      raise ArgumentError, "Give `tenant` or `auth`, not both." if tenant && auth

      auth ||= config.token.auth(tenant: tenant, user_id: user_id, claims: claims) if tenant
      Client.new(base_url: config.base_url!, auth: auth || config.auth, **config.client_options)
    end
  end
end
