// The parts of YOUR app that the samples call. Each one stands for code that you write.
// They are declarations only: the samples are typechecked, and these names have no body here.
import type { Caller } from '@biscuit-ts/core'

/** A user of your app, from your own session or token check. */
export interface AppUser {
  readonly id: string
  readonly orgId: string
  readonly isAdmin: boolean
}

/** Reads the session of a request. `null`: nobody is signed in. */
export declare function userOfSession(request: Request): Promise<AppUser | null>

/** The connection ids that a caller can read in the mirror. */
export declare function connectionsOf(caller: Caller): Promise<string[]>

/** The Slack channel ids that a caller is a member of. */
export declare function slackChannelsOf(caller: Caller): Promise<string[]>

/** The repositories (`owner/name`) that a caller can read. */
export declare function reposOf(caller: Caller): Promise<string[]>

/** `true` when the caller is an admin of the tenant. */
export declare function isAdmin(caller: Caller): boolean

/** Reads a live-update token of your app. `null`: the token is not good. */
export declare function userOfToken(token: string): Promise<AppUser | null>
