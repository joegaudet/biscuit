# frozen_string_literal: true

RSpec.describe Biscuit::Token do
  subject(:token) { described_class.new(secret: SPEC_SECRET) }

  let(:now) { Time.at(1_800_000_000) }

  def decode(part) = JSON.parse(part.tr("-_", "+/").unpack1("m"))

  it "signs a JWT with HS256" do
    head, body, signature = token.sign(tenant: "acme", user_id: 42, now: now).split(".")
    expect(decode(head)).to eq("alg" => "HS256", "typ" => "JWT")
    expect(decode(body)).to eq("tenant" => "acme", "sub" => "42", "aud" => "biscuit",
                               "iat" => 1_800_000_000, "exp" => 1_800_000_060)
    expected = [OpenSSL::HMAC.digest("SHA256", SPEC_SECRET, "#{head}.#{body}")].pack("m0").tr("+/", "-_").delete("=")
    expect(signature).to eq(expected)
  end

  it "matches a known vector" do
    # Made with `CompactSign` of the `jose` package of Node (6.3.1), for the same bytes and secret.
    expect(token.sign(tenant: "acme", user_id: "42", now: now)).to eq(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." \
      "eyJ0ZW5hbnQiOiJhY21lIiwiYXVkIjoiYmlzY3VpdCIsImlhdCI6MTgwMDAwMDAwMCwiZXhwIjoxODAwMDAwMDYwLCJzdWIiOiI0MiJ9." \
      "yi4cxNm_NGCgIgfGirK9N5Cjyc1VvkL35NljMP073XQ"
    )
  end

  it "leaves out the user for a token of the tenant, and adds the claims" do
    payload = token.verify(token.sign(tenant: "acme", claims: { "role" => "admin" }, now: now), now: now)
    expect(payload).not_to have_key("sub")
    expect(payload["claims"]).to eq("role" => "admin")
  end

  it "takes the lifetime and the audience" do
    custom = described_class.new(secret: SPEC_SECRET, ttl: 300, audience: "biscuit-staging")
    payload = custom.verify(custom.sign(tenant: "acme", now: now), now: now)
    expect(payload).to include("exp" => 1_800_000_300, "aud" => "biscuit-staging")
    expect { token.verify(custom.sign(tenant: "acme", now: now), now: now) }.to raise_error(Biscuit::TokenError, /audience/)
  end

  it "needs a tenant" do
    expect { token.sign(tenant: "") }.to raise_error(ArgumentError)
    expect { token.auth(tenant: nil) }.to raise_error(ArgumentError)
  end

  it "needs a secret of 32 bytes or more, and does not repeat it" do
    expect { described_class.new(secret: "short-secret") }.to raise_error(Biscuit::ConfigurationError) { |error|
      expect(error.message).not_to include("short-secret")
    }
    expect { described_class.new(secret: nil) }.to raise_error(Biscuit::ConfigurationError)
    expect { described_class.new(secret: SPEC_SECRET, ttl: 0) }.to raise_error(Biscuit::ConfigurationError)
  end

  describe "#verify" do
    let(:signed) { token.sign(tenant: "acme", user_id: "42", now: now) }

    it "refuses an expired token" do
      expect(token.verify(signed, now: now + 59)).to include("tenant" => "acme")
      expect { token.verify(signed, now: now + 60) }.to raise_error(Biscuit::TokenError, /expired/)
    end

    it "refuses a token of another secret" do
      other = described_class.new(secret: SPEC_SECRET.reverse).sign(tenant: "acme", now: now)
      expect { token.verify(other, now: now) }.to raise_error(Biscuit::TokenError, /signature/)
    end

    it "refuses a changed payload" do
      head, _, signature = signed.split(".")
      forged = [JSON.generate("tenant" => "other", "aud" => "biscuit", "exp" => 1_900_000_000)].pack("m0").delete("=")
      expect { token.verify("#{head}.#{forged}.#{signature}", now: now) }.to raise_error(Biscuit::TokenError)
    end

    it "refuses a token with the algorithm none" do
      _, body, = signed.split(".")
      none = [JSON.generate("alg" => "none", "typ" => "JWT")].pack("m0").delete("=")
      expect { token.verify("#{none}.#{body}.", now: now) }.to raise_error(Biscuit::TokenError)
    end

    it "refuses a text that is no JWT" do
      ["", "a.b", "a.b.c.d", "not a token", nil].each do |text|
        expect { token.verify(text, now: now) }.to raise_error(Biscuit::TokenError)
      end
    end
  end
end
