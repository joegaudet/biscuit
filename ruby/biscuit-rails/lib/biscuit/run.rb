# frozen_string_literal: true

module Biscuit
  # The result of `actions.run`. It is `Run::Done` or `Run::Pending`:
  #
  #   case client.actions.run("github.issues.create", input)
  #   in Biscuit::Run::Done(output:) then output
  #   in Biscuit::Run::Pending(approval:) then approval["id"]
  #   end
  module Run
    # The action ran. `output` is the output of the action. `rate_limit` is a Hash or nil.
    class Done < Data.define(:output, :rate_limit)
      def status = "done"
      def done? = true
      def pending? = false
    end

    # The action waits for a person. `approval` is the Approval, with string keys.
    class Pending < Data.define(:approval)
      def status = "pending"
      def done? = false
      def pending? = true
    end

    # The value of the JSON answer of `POST /actions/:name/run`.
    def self.from(body)
      case body.is_a?(Hash) && body["status"]
      when "done" then Done.new(output: body["output"], rate_limit: body["rateLimit"])
      when "pending" then Pending.new(approval: body.fetch("approval"))
      else raise InvalidResponseError, "The run answer has no known status."
      end
    rescue KeyError
      raise InvalidResponseError, "The pending run answer has no approval."
    end
  end
end
