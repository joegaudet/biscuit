# frozen_string_literal: true

require "json"
require "openssl"

module Biscuit
  # Short-lived signed tokens that tell the Biscuit server who the caller is: a JWT with
  # HMAC-SHA256 (HS256). The Rails app and the Node process share the secret. The `authenticate`
  # hook of the server verifies the token: see the README for that code.
  #
  #   token = Biscuit::Token.new(secret: secret)
  #   client = Biscuit::Client.new(base_url: url, auth: token.auth(tenant: "acme", user_id: "42"))
  class Token
    HEADER = { "alg" => "HS256", "typ" => "JWT" }.freeze
    # RFC 7518, section 3.2: a key of HS256 has 256 bits or more.
    MIN_SECRET_BYTES = 32

    attr_reader :audience, :ttl

    def initialize(secret:, audience: "biscuit", ttl: 60)
      unless secret.is_a?(String) && secret.bytesize >= MIN_SECRET_BYTES
        raise ConfigurationError, "The Biscuit secret needs #{MIN_SECRET_BYTES} bytes or more."
      end
      raise ConfigurationError, "The token lifetime must be a positive number." unless ttl.is_a?(Numeric) && ttl.positive?

      @secret = secret
      @audience = audience
      @ttl = ttl
    end

    # A token for one caller. `user_id` goes in `sub`. `claims` goes in `claims`, as it is.
    def sign(tenant:, user_id: nil, claims: nil, now: Time.now)
      raise ArgumentError, "A token needs a tenant." if tenant.to_s.empty?

      issued = now.to_i
      # @type var payload: Hash[String, untyped]
      payload = { "tenant" => tenant.to_s, "aud" => audience, "iat" => issued, "exp" => issued + ttl.ceil }
      payload["sub"] = user_id.to_s unless user_id.nil?
      payload["claims"] = claims unless claims.nil?
      signing_input = "#{encode(JSON.generate(HEADER))}.#{encode(JSON.generate(payload))}"
      "#{signing_input}.#{encode(digest(signing_input))}"
    end

    # A callable for `Client.new(auth:)`. It signs a new token for each request.
    def auth(tenant:, user_id: nil, claims: nil)
      raise ArgumentError, "A token needs a tenant." if tenant.to_s.empty?

      ->(_request) { { "authorization" => "Bearer #{sign(tenant: tenant, user_id: user_id, claims: claims)}" } }
    end

    # The payload of a token of this secret. Raises `TokenError` for each other token.
    def verify(token, now: Time.now)
      head, body, signature = parts(token)
      raise TokenError, "The token signature is wrong." unless secure_equal?(encode(digest("#{head}.#{body}")), signature)
      raise TokenError, "The token algorithm is not HS256." unless decode(head) == HEADER

      payload = decode(body)
      raise TokenError, "The token has expired." unless payload["exp"].is_a?(Integer) && payload["exp"] > now.to_i
      raise TokenError, "The token is for another audience." unless payload["aud"] == audience

      payload
    end

    # The secret never shows in a log or a console.
    def inspect = "#<#{self.class.name} audience=#{audience.inspect} ttl=#{ttl}>"

    private

    def parts(token)
      head, body, signature, more = token.to_s.split(".", -1)
      raise TokenError, "The token is not a JWT." unless head && body && signature && more.nil?

      [head, body, signature]
    end

    def digest(text) = OpenSSL::HMAC.digest("SHA256", @secret, text)

    def encode(bytes) = [bytes].pack("m0").tr("+/", "-_").delete("=")

    def decode(part)
      padded = part.tr("-_", "+/") + ("=" * ((4 - (part.bytesize % 4)) % 4))
      parsed = JSON.parse(padded.unpack1("m0").to_s)
      raise TokenError, "The token is not a JWT." unless parsed.is_a?(Hash)

      parsed
    rescue ArgumentError, JSON::ParserError
      raise TokenError, "The token is not a JWT."
    end

    def secure_equal?(left, right)
      left.bytesize == right.bytesize && OpenSSL.fixed_length_secure_compare(left, right)
    end
  end
end
