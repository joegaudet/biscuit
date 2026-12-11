# frozen_string_literal: true

module Biscuit
  # The parent of each error of this gem.
  class Error < StandardError; end

  # The configuration of the client is wrong or incomplete.
  class ConfigurationError < Error; end

  # A token of `Biscuit::Token` is not valid.
  class TokenError < Error; end

  # No answer came: the connection failed.
  class ConnectionError < Error; end

  # No answer came in time.
  class TimeoutError < ConnectionError; end

  # A 2xx answer that is not the JSON the route promises.
  class InvalidResponseError < Error; end

  # An answer that is not 2xx. `code` is the Biscuit code of the problem document (RFC 9457), or
  # "UNKNOWN" when the answer is not a problem document.
  class ApiError < Error
    attr_reader :status, :code, :problem

    def initialize(status, problem = nil, headers = {})
      @status = status
      @problem = problem
      @code = problem ? problem["code"] : "UNKNOWN"
      @headers = headers
      super(problem&.[]("detail") || problem&.[]("title") || "The request failed with status #{status}.")
    end

    # The text of the problem, when the server gave one.
    def detail = problem&.[]("detail")
  end

  # INVALID_INPUT (400). `errors` lists each issue: `{ "path" => "/title", "message" => "…" }`.
  class InvalidInputError < ApiError
    def errors = Array(problem&.[]("errors"))
  end

  # UNAUTHENTICATED (401): the `authenticate` hook of the server gave no caller.
  class UnauthenticatedError < ApiError; end

  # FORBIDDEN, CSRF or SESSION_MISMATCH (403): a check of the server said no.
  class ForbiddenError < ApiError; end

  # REFUSED (403): the policy of the host app refused the action or the query.
  class RefusedError < ApiError; end

  # NO_POLICY (403): a write or a query, and the server has no policy.
  class NoPolicyError < ApiError; end

  # NOT_FOUND (404).
  class NotFoundError < ApiError; end

  # NO_CONNECTION (409): the tenant has no connection for this connector.
  class NoConnectionError < ApiError; end

  # NEEDS_REAUTH (409): the person must connect the service again.
  class NeedsReauthError < ApiError; end

  # RATE_LIMITED (429). `retry_after` is in seconds, from the `Retry-After` header.
  class RateLimitedError < ApiError
    def retry_after = Biscuit::Errors.retry_after(@headers["retry-after"])

    # `{ "limit" => …, "remaining" => …, "resetAt" => … }`, or nil.
    def rate_limit = problem&.[]("rateLimit")
  end

  # UPSTREAM (502): the service failed. `upstream_status` is its HTTP status, when known.
  class UpstreamError < ApiError
    def upstream_status = problem&.[]("upstreamStatus")
  end

  # CONFIG or INTERNAL (500), and each other 5xx answer.
  class ServerError < ApiError; end

  # Maps an answer to an error.
  module Errors
    BY_CODE = {
      "INVALID_INPUT" => InvalidInputError,
      "UNAUTHENTICATED" => UnauthenticatedError,
      "FORBIDDEN" => ForbiddenError,
      "CSRF" => ForbiddenError,
      "SESSION_MISMATCH" => ForbiddenError,
      "REFUSED" => RefusedError,
      "NO_POLICY" => NoPolicyError,
      "NOT_FOUND" => NotFoundError,
      "NO_CONNECTION" => NoConnectionError,
      "NEEDS_REAUTH" => NeedsReauthError,
      "RATE_LIMITED" => RateLimitedError,
      "UPSTREAM" => UpstreamError,
      "CONFIG" => ServerError,
      "INTERNAL" => ServerError
    }.freeze

    module_function

    # The error of an answer. `body` is the text of the answer, `headers` has lower-case names.
    def from_response(status, body, headers)
      problem = problem_of(body)
      fallback = status >= 500 ? ServerError : ApiError
      BY_CODE.fetch(problem&.[]("code"), fallback).new(status, problem, headers)
    end

    # The problem document, or nil when the body is not one.
    def problem_of(body)
      parsed = JSON.parse(body.to_s)
      parsed if parsed.is_a?(Hash) && parsed["code"].is_a?(String) && parsed["title"].is_a?(String)
    rescue JSON::ParserError
      nil
    end

    # `Retry-After` in seconds: a number, or an HTTP date.
    def retry_after(value, now: Time.now)
      return nil if value.nil? || value.empty?
      return value.to_f if value.match?(/\A\d+(\.\d+)?\z/)

      [Time.httpdate(value) - now, 0.0].max
    rescue ArgumentError
      nil
    end
  end
end
