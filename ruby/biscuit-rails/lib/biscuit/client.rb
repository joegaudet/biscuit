# frozen_string_literal: true

module Biscuit
  # The client of the Biscuit API. Each method is one route of packages/server/openapi.json.
  # An answer is the parsed JSON, with string keys as the server sends them (`connectionId`).
  #
  #   client = Biscuit::Client.new(base_url: "https://app.example.com/biscuit", auth: auth)
  #   client.actions.run("github.issues.create", { "repo" => "a/b", "title" => "Bug" })
  #
  # Options: `auth` (a callable: `Biscuit::Request` in, a Hash of headers out), `headers`,
  # `open_timeout`, `read_timeout`, `write_timeout` (seconds), `retries`, `backoff`, `max_backoff`.
  class Client
    attr_reader :connectors, :actions, :records, :approvals, :connections

    def initialize(base_url:, auth: nil, **options)
      @transport = Transport.new(base_url: base_url, auth: auth, **options)
      @connectors = Connectors.new(@transport)
      @actions = Actions.new(@transport)
      @records = Records.new(@transport)
      @approvals = Approvals.new(@transport)
      @connections = Connections.new(@transport)
    end

    def base_url = @transport.base_url

    # `{ "status" => "ok" }`. It needs no caller.
    def health = @transport.call(:health)

    # The OpenAPI document of the server.
    def openapi = @transport.call(:openapi)

    # One page of the mirror: `{ "records" => [...], "cursor" => "…" }`. `query` is a Query of
    # Biscuit, with the keys of the API: `type`, `where`, `search`, `linkedTo`, `limit`, …
    def query(query) = @transport.call(:query, body: query)

    # No header and no callable shows in a log or a console.
    def inspect = "#<#{self.class.name} base_url=#{base_url.inspect}>"

    # The parent of each group of routes.
    class Resource
      def initialize(transport)
        @transport = transport
      end

      def inspect = "#<#{self.class.name}>"

      private

      def call(...) = @transport.call(...)
    end

    # `client.connectors`
    class Connectors < Resource
      # Each connector of the server: an Array of ConnectorSummary. Each one has `nativeTypes`:
      # `[{ "name" => "pull_request", "title" => "Pull request", "shared" => "work-item" }]`.
      def list = call(:listConnectors).fetch("connectors")
    end

    # `client.actions`
    class Actions < Resource
      # One page: `{ "actions" => [...], "total" => 12, "cursor" => "…" }`.
      def list(connector: nil, risk: nil, search: nil, limit: nil, cursor: nil)
        call(:listActions, query: { connector:, risk:, search:, limit:, cursor: })
      end

      # Each action of each page. With no block, an Enumerator.
      def all(**filter, &block)
        return enum_for(:all, **filter) unless block

        cursor = nil
        loop do
          page = list(**filter, cursor: cursor)
          page.fetch("actions").each(&block)
          cursor = page["cursor"]
          break if cursor.nil?
        end
      end

      def get(name) = call(:getAction, { name: }).fetch("action")

      # Runs an action. The result is `Biscuit::Run::Done` or `Biscuit::Run::Pending`.
      # The client never sends a run again by itself: the action can be a write.
      def run(name, input = nil, connection_id: nil)
        body = { "input" => input, "connectionId" => connection_id }.compact
        Run.from(call(:runAction, { name: }, body: body))
      end
    end

    # `client.records`. A ref is `{ connector:, type:, id: }`, with symbol or string keys.
    class Records < Resource
      # The record, or nil when there is no such record or the caller cannot see it.
      def get(ref)
        call(:getRecord, params(ref)).fetch("record")
      rescue NotFoundError
        nil
      end

      def links(ref) = call(:getRecordLinks, params(ref)).fetch("links")

      private

      def params(ref)
        %i[connector type id].to_h do |key|
          [key, ref[key] || ref[key.to_s] || raise(ArgumentError, "The record ref has no #{key}.")]
        end
      end
    end

    # `client.approvals`
    class Approvals < Resource
      def list(state: nil) = call(:listApprovals, query: { state: }).fetch("approvals")

      def get(id) = call(:getApproval, { id: }).fetch("approval")

      # The server needs `canApprove` to be true for the caller. `state` is then `approved` or `failed`.
      def approve(id) = call(:approveApproval, { id: }).fetch("approval")

      def reject(id, reason = nil) = call(:rejectApproval, { id: }, body: { "reason" => reason }.compact).fetch("approval")
    end

    # `client.connections`. A connection never holds a token.
    class Connections < Resource
      def list(connector: nil) = call(:listConnections, query: { connector: }).fetch("connections")

      # `{ "connection" => {...}, "sync" => [...] }`.
      def get(id) = call(:getConnection, { id: })

      # `{ "url" => "…" }`: send the browser there. The answer also sets the state cookie of
      # the OAuth flow, which this client does not keep: see the README.
      # `settings` is a Hash of non-secret settings of this one connection, for example a base
      # URL. The server answers 403 unless its `canSetConnectionSettings` hook allows them.
      def start(connector, kind: nil, settings: nil)
        call(:startConnection, { connector: }, body: { "kind" => kind, "settings" => settings }.compact)
      end

      # The OAuth redirect URL. The service sends the browser there: do not fetch it.
      def callback_url(connector) = "#{@transport.base_url}/connections/#{Operations.segment(connector)}/callback"

      # Makes a connection from a pasted token or API key. No answer repeats the token.
      # `settings` is as for `start`. Put a secret in `extra`, never in `settings`.
      def create_with_token(connector, token:, kind: nil, extra: nil, settings: nil)
        body = { "token" => token, "kind" => kind, "extra" => extra, "settings" => settings }.compact
        call(:createConnectionWithToken, { connector: }, body: body).fetch("connection")
      end

      def remove(id) = call(:removeConnection, { id: })
    end
  end
end
