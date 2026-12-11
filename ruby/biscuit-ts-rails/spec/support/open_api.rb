# frozen_string_literal: true

require "json"
require "json_schemer"

# packages/server/openapi.json: the source of truth for the routes and the shapes.
module OpenApi
  PATH = File.expand_path("../../../../packages/server/openapi.json", __dir__)
  FIXTURES = File.expand_path("../fixtures/responses.json", __dir__)
  VERBS = %w[get post put patch delete].freeze

  Route = Data.define(:id, :verb, :path, :spec) do
    # The path template as a pattern: `{name}` is one encoded path part.
    def pattern = /\A#{path.split(/\{\w+\}/, -1).map { |part| Regexp.escape(part) }.join("[^/?]+")}\z/

    def query_names = spec.fetch("parameters", []).select { |p| p["in"] == "query" }.map { |p| p["name"] }

    def request_schema = spec.dig("requestBody", "content", "application/json", "schema")

    def statuses = spec.fetch("responses").keys - ["default"]

    def response_schema(status) = spec.dig("responses", status.to_s, "content", "application/json", "schema")
  end

  module_function

  def document = @document ||= JSON.parse(File.read(PATH))

  def fixtures = @fixtures ||= JSON.parse(File.read(FIXTURES))

  def routes
    @routes ||= document.fetch("paths").flat_map do |path, item|
      item.slice(*VERBS).map { |verb, spec| Route.new(id: spec.fetch("operationId"), verb: verb, path: path, spec: spec) }
    end
  end

  def route(id) = routes.find { |route| route.id == id.to_s } || raise(KeyError, "No operation #{id}.")

  # The route of a request, or nil.
  def match(verb, path) = routes.find { |route| route.verb == verb.downcase && route.pattern.match?(path) }

  # The issues of a value against a schema of the document. `$ref`s are replaced by their target.
  def issues(schema, value)
    JSONSchemer.schema(inline(schema)).validate(value).map { |issue| "#{issue["data_pointer"]}: #{issue["type"]}" }
  end

  def schema(name) = document.dig("components", "schemas", name) || raise(KeyError, "No schema #{name}.")

  def inline(node)
    case node
    when Array then node.map { |item| inline(item) }
    when Hash
      return inline(schema(node["$ref"].delete_prefix("#/components/schemas/"))) if node.key?("$ref")

      node.transform_values { |item| inline(item) }
    else node
    end
  end
end
