# frozen_string_literal: true

module Biscuit
  # The settings of `Biscuit.client`. In Rails, set them on `config.biscuit`.
  class Configuration
    CLIENT_OPTIONS = %i[headers open_timeout read_timeout write_timeout retries backoff max_backoff].freeze

    # - base_url: the URL of the Biscuit API with the base path: "https://app.example.com/biscuit".
    # - secret: the secret that signs the caller tokens. The Node process has the same one.
    # - audience, token_ttl: the `aud` claim ("biscuit") and the lifetime in seconds (60).
    # - auth: a callable for your own scheme. It replaces the signed token.
    # - tenant_of, user_id_of: callables for `biscuit_for(user)`.
    attr_accessor(*CLIENT_OPTIONS, :base_url, :secret, :audience, :token_ttl, :auth, :tenant_of, :user_id_of)

    def initialize
      @audience = "biscuit"
      @token_ttl = 60
      @user_id_of = ->(user) { user.id.to_s }
    end

    def base_url!
      found = base_url.to_s
      raise ConfigurationError, "Set `config.biscuit.base_url`." if found.empty?

      found
    end

    # The timeouts, the retries and the static headers that are set.
    def client_options = CLIENT_OPTIONS.to_h { |name| [name, public_send(name)] }.compact

    # The signer of the caller tokens.
    def token
      key = secret.to_s
      raise ConfigurationError, "Set `config.biscuit.secret`, or give your own `auth`." if key.empty?

      Token.new(secret: key, audience: audience, ttl: token_ttl)
    end

    # Copies the options of `config.biscuit`. An unknown name is an error.
    def merge!(options)
      options.each do |name, value|
        raise ConfigurationError, "Unknown Biscuit option: #{name}." unless respond_to?("#{name}=")

        public_send("#{name}=", value)
      end
      self
    end

    # The secret never shows in a log or a console.
    def inspect = "#<#{self.class.name} base_url=#{base_url.inspect}>"
  end
end
