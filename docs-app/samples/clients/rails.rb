# config/initializers/biscuit.rb
Rails.application.configure do
  config.biscuit.base_url = "https://app.example.com/biscuit" # with the base path
  config.biscuit.secret = Rails.application.credentials.dig(:biscuit, :client_secret)
  config.biscuit.tenant_of = ->(user) { user.organization_id }
end

# app/controllers/issues_controller.rb
class IssuesController < ApplicationController
  include Biscuit::Rails::Controller

  def create
    result = biscuit.actions.run("github.issues.create", { "repo" => "acme/app", "title" => params[:title] })
    if result.pending?
      render json: { approval: result.approval["id"] }, status: :accepted
    else
      render json: result.output
    end
  end
end
