// The `authorize` hook of a Dovetail server, for the rooms of Biscuit.
import { isArray, isPlainObject, isString } from '@sindresorhus/is'
import type { Biscuit, Caller, Policy, Visibility } from '@biscuit-ts/core'
import { isBiscuitRoom, parseRoomName, type RoomParts } from './names.js'

/** The actions of the Dovetail `authorize` hook. */
export type RoomAction = 'join' | 'write'

export interface AuthorizeRoomOptions<U> {
  /**
   * The Biscuit caller of a Dovetail user. Return `undefined` for a user that has no access.
   * The tenant must come from the session of the host app, never from the client.
   */
  readonly caller: (user: U) => Caller | undefined | Promise<Caller | undefined>
  /**
   * The policy of the host app: the same object that `createBiscuit` got. Its `filterQuery`
   * decides who can join. With no policy, a join is refused, but in development mode.
   */
  readonly policy?: Pick<Policy, 'filterQuery'>
  /** Decides the rooms that are not Biscuit rooms. Default: refuse. */
  readonly otherRooms?: (
    user: U | null,
    room: string,
    action: RoomAction,
  ) => boolean | Promise<boolean>
  /** Gets an error of a hook. The join is refused. */
  readonly onError?: (error: unknown) => void
}

/** `true` when the visibility shows each record of the room. */
export function visibilityCovers(
  visibility: Visibility,
  room: RoomParts,
  connectionIds: readonly string[],
): boolean {
  if (!isPlainObject(visibility)) return false
  const { connections, scopes } = visibility
  if (connections !== undefined) {
    // A room holds the records of each connection of the connector. So each must be visible.
    if (!isArray(connections) || connectionIds.length === 0) return false
    if (!connectionIds.every(id => connections.includes(id))) return false
  }
  if (scopes === undefined) return true
  if (!isPlainObject(scopes)) return false
  const allowed = Object.hasOwn(scopes, room.connector) ? scopes[room.connector] : undefined
  if (allowed === 'all') return true
  if (!isArray(allowed) || room.scope === undefined) return false
  return allowed.includes(room.scope)
}

/**
 * Makes the `authorize(user, room, action)` hook of a Dovetail server.
 *
 * - A client can never `write` to a Biscuit room. Only the server publishes there.
 * - A `join` needs a user, a caller of the tenant of the room, and a `filterQuery` answer
 *   that shows the connector and the scope of the room.
 * - Each doubt and each error is a refusal.
 */
export function authorizeRoom<U = { id: string }>(
  biscuit: Pick<Biscuit, 'mode' | 'store' | 'connectors'>,
  options: AuthorizeRoomOptions<U>,
): (user: U | null, room: string, action: RoomAction) => Promise<boolean> {
  return async (user, room, action) => {
    try {
      if (!isBiscuitRoom(room)) {
        return options.otherRooms ? (await options.otherRooms(user, room, action)) === true : false
      }
      if (action !== 'join') return false
      if (user === null || user === undefined) return false
      const parts = parseRoomName(room)
      if (!parts || !biscuit.connectors.has(parts.connector)) return false
      const caller = await options.caller(user)
      if (!caller || !isString(caller.tenant) || caller.tenant.trim() === '') return false
      if (caller.tenant !== parts.tenant) return false

      if (!options.policy) return biscuit.mode === 'development'
      const visibility = await options.policy.filterQuery({ connectors: [parts.connector] }, caller)
      if (visibility === 'refuse' || !isPlainObject(visibility)) return false
      const connections =
        visibility.connections === undefined
          ? []
          : await biscuit.store.listConnections(parts.tenant, { connector: parts.connector })
      return visibilityCovers(
        visibility,
        parts,
        connections
          .filter(connection => connection.status !== 'removed')
          .map(connection => connection.id),
      )
    } catch (error) {
      try {
        options.onError?.(error)
      } catch {
        // Still a refusal.
      }
      return false
    }
  }
}
