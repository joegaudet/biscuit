import { isPlainObject } from '@sindresorhus/is'

const REPLY = Symbol('biscuit.fake-reply')

/** A response with a status and headers. Make it with `reply()`. */
export interface FakeReply {
  readonly [REPLY]: true
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

/** Makes a response with a status and headers. The body is sent as JSON. */
export function reply(
  body?: unknown,
  init: { status?: number; headers?: Readonly<Record<string, string>> } = {},
): FakeReply {
  return {
    [REPLY]: true,
    status: init.status ?? (body === undefined ? 204 : 200),
    headers: init.headers ?? {},
    body,
  }
}

export function isReply(value: unknown): value is FakeReply {
  return isPlainObject(value) && (value as { [REPLY]?: unknown })[REPLY] === true
}
