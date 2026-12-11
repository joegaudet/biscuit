// Route handlers that page a list the way services do: Link header, cursor and Relay.
import { isPlainObject, isString } from '@sindresorhus/is'
import type { FakeHandler, FakeRequest, GraphqlHandler } from './fake-service.js'
import { reply } from './reply.js'

function readParam(request: FakeRequest, name: string): string | undefined {
  const fromQuery = request.query.get(name)
  if (fromQuery !== null) return fromQuery
  if (
    isPlainObject(request.body) &&
    request.body[name] !== undefined &&
    request.body[name] !== null
  ) {
    return String(request.body[name])
  }
  return undefined
}

export interface LinkPagesOptions {
  /** Default `page`. */
  readonly pageParam?: string
  /** Default `per_page`. */
  readonly perPageParam?: string
  /** The page size when the request has none. Default 30. */
  readonly perPage?: number
}

/** Pages with `page` and `per_page`, and a `Link` header with `next`, `prev`, `first`, `last`. */
export function linkHeaderPages(
  items: readonly unknown[],
  options: LinkPagesOptions = {},
): FakeHandler {
  const pageParam = options.pageParam ?? 'page'
  const perPageParam = options.perPageParam ?? 'per_page'
  return request => {
    const perPage = Math.max(1, Number(readParam(request, perPageParam) ?? options.perPage ?? 30))
    const page = Math.max(1, Number(readParam(request, pageParam) ?? 1))
    const last = Math.max(1, Math.ceil(items.length / perPage))
    const link = (target: number, rel: string): string => {
      const url = new URL(request.url)
      url.searchParams.set(pageParam, String(target))
      return `<${url.href}>; rel="${rel}"`
    }
    const links: string[] = []
    if (page < last) links.push(link(page + 1, 'next'), link(last, 'last'))
    if (page > 1) links.push(link(page - 1, 'prev'), link(1, 'first'))
    return reply(items.slice((page - 1) * perPage, page * perPage), {
      headers: links.length > 0 ? { link: links.join(', ') } : {},
    })
  }
}

export interface CursorPagesOptions {
  /** Where the request has the cursor (query or JSON body). Default `cursor`. */
  readonly cursorParam?: string
  /** Where the request has the page size. Default `limit`. */
  readonly limitParam?: string
  /** The page size when the request has none. Default 2. */
  readonly pageSize?: number
  /** Builds the response body. Default `{ items, next_cursor, has_more }`. */
  readonly shape?: (page: {
    items: readonly unknown[]
    nextCursor: string | undefined
    hasMore: boolean
  }) => unknown
}

const encodeCursor = (offset: number): string => `cursor-${offset}`
const decodeCursor = (cursor: string | undefined | null): number | undefined => {
  if (!isString(cursor) || cursor === '') return 0
  const match = /^cursor-(\d+)$/.exec(cursor)
  return match ? Number(match[1]) : undefined
}

/** Pages with an opaque cursor. An unknown cursor gets a 400. */
export function cursorPages(
  items: readonly unknown[],
  options: CursorPagesOptions = {},
): FakeHandler {
  const shape =
    options.shape ??
    (page => ({ items: page.items, next_cursor: page.nextCursor ?? null, has_more: page.hasMore }))
  return request => {
    const offset = decodeCursor(readParam(request, options.cursorParam ?? 'cursor'))
    if (offset === undefined) return reply({ message: 'Invalid cursor' }, { status: 400 })
    const size = Math.max(
      1,
      Number(readParam(request, options.limitParam ?? 'limit') ?? options.pageSize ?? 2),
    )
    const end = offset + size
    const hasMore = end < items.length
    return shape({
      items: items.slice(offset, end),
      nextCursor: hasMore ? encodeCursor(end) : undefined,
      hasMore,
    })
  }
}

export interface RelayConnection<T> {
  readonly nodes: T[]
  readonly edges: { node: T; cursor: string }[]
  readonly pageInfo: {
    hasNextPage: boolean
    hasPreviousPage: boolean
    startCursor: string | null
    endCursor: string | null
  }
}

/** One page of a Relay connection, for `first` and `after`. */
export function relayConnection<T>(
  items: readonly T[],
  args: { first?: number | null; after?: string | null } = {},
): RelayConnection<T> {
  const offset = decodeCursor(args.after) ?? 0
  const size = Math.max(1, Number(args.first ?? 50))
  const slice = items.slice(offset, offset + size)
  return {
    nodes: slice,
    edges: slice.map((node, index) => ({ node, cursor: encodeCursor(offset + index + 1) })),
    pageInfo: {
      hasNextPage: offset + size < items.length,
      hasPreviousPage: offset > 0,
      startCursor: slice.length > 0 ? encodeCursor(offset + 1) : null,
      endCursor: slice.length > 0 ? encodeCursor(offset + slice.length) : null,
    },
  }
}

/** A GraphQL handler that pages a list as a Relay connection, from the variables. */
export function relayPages<T>(
  items: readonly T[],
  options: { firstVariable?: string; afterVariable?: string; pageSize?: number } = {},
): GraphqlHandler {
  return call => {
    const first = call.variables[options.firstVariable ?? 'first']
    const after = call.variables[options.afterVariable ?? 'after']
    return relayConnection(items, {
      first: first === undefined || first === null ? (options.pageSize ?? 2) : Number(first),
      after: isString(after) ? after : null,
    })
  }
}
