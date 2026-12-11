# frozen_string_literal: true

module Biscuit
  # One route of the server. `id` is the `operationId` of packages/server/openapi.json.
  # `retry` says that the client can send the request again: see Transport.
  class Operation < Data.define(:id, :verb, :path, :retry, :client_method)
    # The path with each `{name}` replaced by the URL-encoded value.
    def expand(params)
      path.gsub(/\{(\w+)\}/) { Operations.segment(params.fetch(Regexp.last_match(1).to_s.to_sym)) }
    end
  end

  # The route table of the client. A contract spec compares it with the OpenAPI document.
  module Operations
    # A read is sent again after a failure. `POST /query` is a read. A `DELETE` is not sent
    # again: after a lost answer, the second try gives a 404. A write is never sent again.
    ROWS = [
      [:health, :get, "/health", true, "health"],
      [:openapi, :get, "/openapi.json", true, "openapi"],
      [:listConnectors, :get, "/connectors", true, "connectors.list"],
      [:listActions, :get, "/actions", true, "actions.list"],
      [:getAction, :get, "/actions/{name}", true, "actions.get"],
      [:runAction, :post, "/actions/{name}/run", false, "actions.run"],
      [:query, :post, "/query", true, "query"],
      [:getRecord, :get, "/records/{connector}/{type}/{id}", true, "records.get"],
      [:getRecordLinks, :get, "/records/{connector}/{type}/{id}/links", true, "records.links"],
      [:listApprovals, :get, "/approvals", true, "approvals.list"],
      [:getApproval, :get, "/approvals/{id}", true, "approvals.get"],
      [:approveApproval, :post, "/approvals/{id}/approve", false, "approvals.approve"],
      [:rejectApproval, :post, "/approvals/{id}/reject", false, "approvals.reject"],
      [:listConnections, :get, "/connections", true, "connections.list"],
      [:getConnection, :get, "/connections/{id}", true, "connections.get"],
      [:removeConnection, :delete, "/connections/{id}", false, "connections.remove"],
      [:startConnection, :post, "/connections/{connector}/start", false, "connections.start"],
      [:createConnectionWithToken, :post, "/connections/{connector}/token", false, "connections.create_with_token"]
    ].freeze
    TABLE = ROWS.to_h do |id, verb, path, again, client_method|
      [id, Operation.new(id: id, verb: verb, path: path, retry: again, client_method: client_method)]
    end.freeze

    # Routes that this client does not call, with the reason.
    NOT_CALLED = {
      completeConnection: "The service sends the browser there. `connections.callback_url` gives the URL.",
      receiveWebhook: "The service calls it. The Node web process receives each webhook."
    }.freeze

    module_function

    def fetch(id) = TABLE.fetch(id)

    # One path part, encoded as `encodeURIComponent` does: the record id `a/b` is `a%2Fb`.
    def segment(value)
      text = value.to_s
      raise ArgumentError, "A path part must not be empty." if text.empty?

      URI.encode_uri_component(text).gsub("+", "%20")
    end
  end
end
