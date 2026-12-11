# frozen_string_literal: true

require "json"
require "net/http"
require "openssl"
require "time"
require "uri"

module Biscuit
  # What the `auth` callable gets: the operation id, the HTTP verb in upper case, and the URL.
  class Request < Data.define(:operation, :verb, :url); end

  # Sends one operation with net/http. It writes no log, so no token goes in a log.
  class Transport
    RETRY_STATUSES = [502, 503, 504].freeze
    NETWORK_ERRORS = [SocketError, SystemCallError, IOError, OpenSSL::SSL::SSLError, Net::ProtocolError].freeze
    VERBS = { get: Net::HTTP::Get, post: Net::HTTP::Post, delete: Net::HTTP::Delete }.freeze
    DEFAULTS = { headers: nil, open_timeout: 5, read_timeout: 30, write_timeout: 30, retries: 2,
                 backoff: 0.25, max_backoff: 5.0, sleeper: nil }.freeze

    attr_reader :base_url

    def initialize(base_url:, auth: nil, **options)
      unknown = options.keys - DEFAULTS.keys
      raise ArgumentError, "Unknown options: #{unknown.join(", ")}." unless unknown.empty?

      @base_url = self.class.base(base_url)
      @auth = auth
      @options = DEFAULTS.merge(options.compact)
      @sleeper = @options[:sleeper] || Kernel.method(:sleep)
    end

    # The base URL with no slash at the end. It must be an http or https URL.
    def self.base(url)
      uri = URI.parse(url.to_s)
      raise ConfigurationError, "Set the Biscuit base URL, with the base path." unless uri.is_a?(URI::HTTP) && uri.host
      raise ConfigurationError, "The Biscuit base URL must not hold a user or a password." if uri.userinfo

      url.to_s.sub(%r{/+\z}, "")
    rescue URI::InvalidURIError
      raise ConfigurationError, "The Biscuit base URL is not a URL."
    end

    # The parsed JSON of the answer, or nil for a 204.
    def call(id, params = {}, query: {}, body: nil)
      operation = Operations.fetch(id)
      uri = URI.parse("#{base_url}#{operation.expand(params)}#{search(query)}")
      attempt = 0
      begin
        parse(send_once(operation, uri, body))
      rescue ConnectionError, ApiError => e
        delay = operation.retry && attempt < @options[:retries] ? retry_delay(e, attempt) : nil
        raise unless delay

        attempt += 1
        @sleeper.call(delay)
        retry
      end
    end

    private

    def search(query)
      pairs = query.reject { |_, value| value.nil? || value.to_s.empty? }
      pairs.empty? ? "" : "?#{URI.encode_www_form(pairs)}"
    end

    # The seconds to wait before the next try, or nil when the error is final.
    def retry_delay(error, attempt)
      ceiling = [@options[:max_backoff], @options[:backoff] * (2**attempt)].min
      case error
      when RateLimitedError
        wait = error.retry_after || ceiling
        wait <= @options[:max_backoff] ? wait : nil
      when ApiError then RETRY_STATUSES.include?(error.status) ? jitter(ceiling) : nil
      else jitter(ceiling)
      end
    end

    def jitter(ceiling) = ceiling * (0.5 + (rand * 0.5))

    def send_once(operation, uri, body)
      request = VERBS.fetch(operation.verb).new(uri)
      headers(operation, uri, body).each { |name, value| request[name] = value }
      request.body = JSON.generate(body) unless body.nil?
      connection(uri).start { |http| http.request(request) }
    rescue Net::OpenTimeout, Net::ReadTimeout, Net::WriteTimeout, Timeout::Error
      raise TimeoutError, "The Biscuit server gave no answer in time (#{operation.id})."
    rescue *NETWORK_ERRORS => e
      # The message of the error can hold the address, never a header.
      raise ConnectionError, "The request to the Biscuit server failed (#{operation.id}): #{e.class}."
    end

    def headers(operation, uri, body)
      request = Request.new(operation: operation.id, verb: operation.verb.to_s.upcase, url: uri.to_s)
      found = { "accept" => "application/json" }.merge(@options[:headers].to_h, own_headers(request))
      found = found.transform_keys(&:to_s)
      body.nil? ? found : found.merge("content-type" => "application/json")
    end

    # The headers of the `auth` callable, for this one request.
    def own_headers(request)
      auth = @auth
      return {} unless auth

      found = auth.call(request)
      raise ConfigurationError, "The `auth` callable must return a Hash of headers." unless found.is_a?(Hash)

      found
    end

    def connection(uri)
      http = Net::HTTP.new(uri.host.to_s, uri.port)
      http.use_ssl = uri.scheme == "https"
      http.open_timeout = @options[:open_timeout]
      http.read_timeout = @options[:read_timeout]
      http.write_timeout = @options[:write_timeout]
      # net/http sends an idempotent request again by itself. The retry rule of this class is the only one.
      http.max_retries = 0
      http
    end

    def parse(response)
      status = response.code.to_i
      raise Errors.from_response(status, response.body, response.each_header.to_h) unless (200..299).cover?(status)
      return nil if status == 204

      JSON.parse(response.body.to_s)
    rescue JSON::ParserError
      raise InvalidResponseError, "The Biscuit server gave a #{status} answer that is not JSON."
    end
  end
end
