# frozen_string_literal: true

require "json"
require "webrick"
require_relative "open_api"

# A local HTTP server that answers as the Biscuit server does. It finds the operation of a
# request in the OpenAPI document, and answers with the fixture of that operation. It keeps each
# request, so that a spec can check what the client sent.
class StubServer
  BASE_PATH = "/biscuit"
  Seen = Data.define(:operation, :verb, :path, :query, :headers, :body) do
    def json = JSON.parse(body)
  end
  Answer = Data.define(:status, :body, :headers, :delay)

  # Each verb goes to the stub. WEBrick's own handler knows only GET, POST and PUT.
  class Servlet < WEBrick::HTTPServlet::AbstractServlet
    def initialize(server, stub)
      super(server)
      @stub = stub
    end

    def service(request, response) = @stub.handle(request, response)
  end

  attr_reader :requests

  def initialize
    @requests = []
    @queued = Hash.new { |hash, key| hash[key] = [] }
    @server = WEBrick::HTTPServer.new(Port: 0, BindAddress: "127.0.0.1", AccessLog: [],
                                      Logger: WEBrick::Log.new(File::NULL))
    @server.mount("/", Servlet, self)
    @thread = Thread.new { @server.start }
  end

  def base_url = "http://127.0.0.1:#{@server.config[:Port]}#{BASE_PATH}"

  def stop
    @server.shutdown
    @thread.join
  end

  def reset
    @requests.clear
    @queued.clear
  end

  # The next answer of an operation. Without one, the answer is the 2xx fixture.
  def answer(operation, status:, body: nil, headers: {}, delay: 0)
    @queued[operation.to_s] << Answer.new(status: status, body: body, headers: headers, delay: delay)
  end

  # The next answer of an operation is the problem fixture of a code.
  def problem(operation, code, headers: {})
    body = OpenApi.fixtures.fetch("problems").fetch(code)
    answer(operation, status: body.fetch("status"), body: body,
                      headers: { "content-type" => "application/problem+json" }.merge(headers))
  end

  def last = requests.last

  def handle(request, response)
    raw_path, query = request.unparsed_uri.split("?", 2)
    route = raw_path.start_with?(BASE_PATH) ? OpenApi.match(request.request_method, raw_path.delete_prefix(BASE_PATH)) : nil
    @requests << Seen.new(operation: route&.id, verb: request.request_method, path: raw_path, query: query,
                          headers: request.header.transform_values(&:first), body: request.body)
    write(response, route ? (@queued[route.id].shift || default(route)) : not_found)
  end

  private

  def default(route)
    status, body = OpenApi.fixtures.fetch("responses").fetch(route.id).first
    Answer.new(status: status.to_i, body: body, headers: {}, delay: 0)
  end

  def not_found
    body = OpenApi.fixtures.dig("problems", "NOT_FOUND")
    Answer.new(status: 404, body: body, headers: { "content-type" => "application/problem+json" }, delay: 0)
  end

  def write(response, answer)
    sleep(answer.delay) if answer.delay.positive?
    response.status = answer.status
    response["content-type"] = "application/json"
    answer.headers.each { |name, value| response[name] = value }
    response.body = answer.body.is_a?(String) ? answer.body : JSON.generate(answer.body) unless answer.body.nil?
  end
end
