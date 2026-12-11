# frozen_string_literal: true

require "action_controller/railtie"
require "biscuit-ts-rails"

# A small Rails app for the specs.
class SpecApp < Rails::Application
  config.eager_load = false
  config.load_defaults Rails::VERSION::STRING.to_f
  config.logger = Logger.new(File::NULL)
  config.secret_key_base = "spec"
  config.hosts.clear

  config.biscuit.base_url = "http://127.0.0.1:9/biscuit"
  config.biscuit.secret = SPEC_SECRET
  config.biscuit.read_timeout = 12
  config.biscuit.tenant_of = :organization_id.to_proc
end

# An initializer of the app can also set an option: the Railtie reads them after each initializer.
SpecApp.initializer("spec.biscuit") { |app| app.config.biscuit.retries = 1 }
SpecApp.initialize!

# What the Railtie made of `config.biscuit` when the app started.
BOOT_CONFIG = Biscuit.config

SpecUser = Struct.new(:id, :organization_id)

class IssuesController < ActionController::Base
  include Biscuit::Rails::Controller

  def create
    result = biscuit.actions.run("github.issues.create", { "title" => params[:title] })
    render json: { status: result.status, output: result.try(:output), approval: result.try(:approval)&.fetch("id") }
  end

  def tenant
    render json: biscuit_for(tenant: "acme").connectors.list
  end

  private

  def current_user = SpecUser.new(request.headers["x-user"].to_i, request.headers["x-org"].presence)
end
