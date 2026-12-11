# frozen_string_literal: true

require "active_support/concern"

module Biscuit
  module Rails
    # A controller concern:
    #
    #   class ApplicationController < ActionController::Base
    #     include Biscuit::Rails::Controller
    #   end
    #
    #   biscuit.actions.run("slack.chat.postMessage", { ... }) # as `current_user`
    #   biscuit_for(other_user).query({ "type" => "issue" })
    #   biscuit_for(tenant: "acme")                            # the tenant, with no user
    module Controller
      extend ActiveSupport::Concern

      private

      # A client for the current user. One for each request.
      def biscuit = @biscuit ||= biscuit_for(send(:current_user))

      # A client for a user, a tenant, or both. The tenant of a user comes from
      # `config.biscuit.tenant_of`. With no tenant, this raises: the client never guesses one.
      def biscuit_for(user = nil, tenant: nil)
        tenant ||= Biscuit.config.tenant_of&.call(user) if user
        raise Biscuit::ConfigurationError, "No tenant: set `config.biscuit.tenant_of`, or give `tenant:`." if tenant.to_s.empty?

        Biscuit.client(tenant: tenant, user_id: user && Biscuit.config.user_id_of.call(user))
      end
    end
  end
end
