# frozen_string_literal: true

RSpec.describe Biscuit::ApiError do
  include_context "with a stub server"

  expected = {
    "INVALID_INPUT" => Biscuit::InvalidInputError, "UNAUTHENTICATED" => Biscuit::UnauthenticatedError,
    "WEBHOOK_SIGNATURE" => described_class, "REFUSED" => Biscuit::RefusedError, "NO_POLICY" => Biscuit::NoPolicyError,
    "FORBIDDEN" => Biscuit::ForbiddenError, "CSRF" => Biscuit::ForbiddenError,
    "SESSION_MISMATCH" => Biscuit::ForbiddenError, "NOT_FOUND" => Biscuit::NotFoundError,
    "METHOD_NOT_ALLOWED" => described_class, "NO_CONNECTION" => Biscuit::NoConnectionError,
    "NEEDS_REAUTH" => Biscuit::NeedsReauthError, "PAYLOAD_TOO_LARGE" => described_class,
    "UNSUPPORTED_MEDIA_TYPE" => described_class, "RATE_LIMITED" => Biscuit::RateLimitedError,
    "CONFIG" => Biscuit::ServerError, "INTERNAL" => Biscuit::ServerError, "UPSTREAM" => Biscuit::UpstreamError
  }

  it "has a class for each problem code of the OpenAPI document" do
    expect(expected.keys).to match_array(OpenApi.document.fetch("x-biscuit-problems").keys)
  end

  expected.each do |code, error_class|
    it "maps #{code} to #{error_class}" do
      stub.problem(:runAction, code)
      problem = OpenApi.fixtures.dig("problems", code)
      expect { client.actions.run("github.issues.create") }.to raise_error(error_class) { |error|
        expect(error.class).to eq(error_class)
        expect(error).to have_attributes(code: code, status: problem["status"], problem: problem)
        expect(error.message).to eq(problem["detail"] || problem["title"])
      }
    end
  end

  it "gives the issues of an invalid input" do
    stub.problem(:runAction, "INVALID_INPUT")
    expect { client.actions.run("github.issues.create") }.to raise_error(Biscuit::InvalidInputError) { |error|
      expect(error.errors).to eq([{ "path" => "/title", "message" => "Required." }])
      expect(error.detail).to eq("github.issues.create: invalid input at /title.")
    }
  end

  it "gives the retry time and the rate limit of a 429" do
    stub.problem(:runAction, "RATE_LIMITED", headers: { "retry-after" => "17" })
    expect { client.actions.run("github.issues.list") }.to raise_error(Biscuit::RateLimitedError) { |error|
      expect(error.retry_after).to eq(17.0)
      expect(error.rate_limit).to include("remaining" => 0)
    }
  end

  it "reads a Retry-After that is a date, and gives nil for one that is absent or wrong" do
    now = Time.utc(2026, 12, 11, 10, 0, 0)
    expect(Biscuit::Errors.retry_after("Fri, 11 Dec 2026 10:00:30 GMT", now: now)).to eq(30.0)
    expect(Biscuit::Errors.retry_after("Fri, 11 Dec 2026 09:00:00 GMT", now: now)).to eq(0.0)
    expect(Biscuit::Errors.retry_after(nil)).to be_nil
    expect(Biscuit::Errors.retry_after("soon")).to be_nil
  end

  it "gives the status of the service for an upstream failure" do
    stub.problem(:runAction, "UPSTREAM")
    expect { client.actions.run("github.issues.list") }.to raise_error(Biscuit::UpstreamError) { |error|
      expect(error.upstream_status).to eq(503)
    }
  end

  it "has one parent for each error of an answer" do
    expect(expected.values.uniq).to all(be <= described_class)
    expect(described_class).to be < Biscuit::Error
  end

  it "gives UNKNOWN for an answer that is not a problem" do
    stub.answer(:health, status: 418, body: "<html>teapot</html>", headers: { "content-type" => "text/html" })
    expect { client.health }.to raise_error(described_class) { |error|
      expect(error).to have_attributes(code: "UNKNOWN", status: 418, problem: nil)
      expect(error.message).to eq("The request failed with status 418.")
    }
  end

  it "gives a server error for a 5xx that is not a problem" do
    stub.answer(:approveApproval, status: 500, body: { "message" => "boom" })
    expect { client.approvals.approve("apr_1") }.to raise_error(Biscuit::ServerError) { |error|
      expect(error.code).to eq("UNKNOWN")
    }
  end

  it "refuses a 2xx answer that is not JSON" do
    stub.answer(:health, status: 200, body: "ok")
    expect { client.health }.to raise_error(Biscuit::InvalidResponseError)
  end
end
