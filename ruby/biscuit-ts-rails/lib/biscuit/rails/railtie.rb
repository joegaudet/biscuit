# frozen_string_literal: true

require "rails/railtie"

module Biscuit
  module Rails
    # Gives the app `config.biscuit`:
    #
    #   # config/application.rb, an environment file or an initializer
    #   config.biscuit.base_url = "https://app.example.com/biscuit"
    #   config.biscuit.secret = Rails.application.credentials.dig(:biscuit, :secret)
    #   config.biscuit.tenant_of = ->(user) { user.organization_id }
    class Railtie < ::Rails::Railtie
      config.biscuit = ActiveSupport::OrderedOptions.new

      # After each initializer of the app, so that an initializer can set the options.
      config.after_initialize { |app| Biscuit.config.merge!(app.config.biscuit) }
    end
  end
end
