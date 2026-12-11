// Reads the result of a Biscuit tool (`@biscuit-ts/tools`) as a chat holds it.
//
// A transport can give the output in more than one form: the `ToolResult` of `execute`, its
// `structured` object, its JSON `text`, or the result of the MCP server (`structuredContent`).
// `readToolResult` takes each form and gives one of four views.
import is from '@sindresorhus/is'
import type { MirrorRecord } from '@biscuit-ts/core'
import { isRef } from './links.ts'

export type BiscuitToolView =
  | {
      readonly kind: 'done'
      /** The action name, for a result of an action. */
      readonly action?: string
      /** The content. It is data of a service: show it as text. */
      readonly data: unknown
      /** `true` when the tool cut the output to fit its size limit. */
      readonly truncated: boolean
      /** `true` when the cut left `data` as the start of a JSON text, not as a value. */
      readonly partial: boolean
    }
  | {
      readonly kind: 'pending'
      /** The id of the approval. The card loads the approval from the server with it. */
      readonly approvalId: string
      readonly action?: string
    }
  | {
      readonly kind: 'error'
      /** The code of the `BiscuitError`: `REFUSED`, `NO_POLICY`, `NOT_FOUND`, … */
      readonly code: string
      readonly message: string
      readonly hint?: string
    }
  /** A value that is not a result of a Biscuit tool. */
  | { readonly kind: 'unknown'; readonly value: unknown }

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** The structured object in any of the forms that a transport gives. */
function unwrap(output: unknown, depth = 0): unknown {
  if (depth > 3) return output
  if (is.string(output)) {
    const parsed = parse(output)
    return is.plainObject(parsed) ? unwrap(parsed, depth + 1) : output
  }
  if (!is.plainObject(output)) return output
  // The `ToolResult` of `execute`.
  if (is.plainObject(output['structured'])) return output['structured']
  // The result of the MCP server.
  if (is.plainObject(output['structuredContent'])) return output['structuredContent']
  if (is.array(output['content']) && !('status' in output)) {
    const first = output['content'].find(
      item => is.plainObject(item) && item['type'] === 'text' && is.string(item['text']),
    ) as { text: string } | undefined
    if (first) return unwrap(first.text, depth + 1)
  }
  return output
}

const optional = <K extends string>(key: K, value: unknown): { [P in K]?: string } =>
  (is.nonEmptyString(value) ? { [key]: clip(value, 500) } : {}) as { [P in K]?: string }

/** Reads the output of a tool call. It never throws. */
export function readToolResult(output: unknown): BiscuitToolView {
  const value = unwrap(output)
  if (!is.plainObject(value)) return { kind: 'unknown', value }
  const status = value['status']

  if (
    (status === 'pending_approval' || status === 'pending') &&
    is.nonEmptyString(value['approvalId'])
  ) {
    return {
      kind: 'pending',
      approvalId: value['approvalId'],
      ...optional('action', value['action']),
    }
  }
  if (status === 'error') {
    return {
      kind: 'error',
      code: is.nonEmptyString(value['code']) ? clip(value['code'], 40) : 'ERROR',
      message: is.nonEmptyString(value['message'])
        ? clip(value['message'], 500)
        : 'The tool failed.',
      ...optional('hint', value['hint']),
    }
  }
  // `untrusted()` of core: `{ notice, data }`. The tools add `status: 'done'` around it.
  const wrapped = 'data' in value && is.string(value['notice'])
  if (status === 'done' || wrapped) {
    const truncated = value['truncated'] === true
    let data: unknown
    if ('data' in value) data = value['data']
    else {
      // A result of Biscuit itself (`biscuit_find_actions`): the fields are the content.
      const { status: _status, truncated: _truncated, truncation: _truncation, ...rest } = value
      data = rest
    }
    return {
      kind: 'done',
      ...optional('action', value['action']),
      data,
      truncated,
      partial: truncated && is.string(data),
    }
  }
  return { kind: 'unknown', value }
}

/** One record of a tool result, with the short text of a search hit. */
export interface ToolRecord {
  readonly key: string
  readonly record: MirrorRecord
  /** The part of the text that `biscuit_search` gives. */
  readonly snippet?: string
}

function toolRecord(item: unknown, index: number): ToolRecord | undefined {
  if (!isRef(item)) return undefined
  const source = item as unknown as Record<string, unknown>
  const shared = source['shared']
  const record: MirrorRecord = {
    connector: item.connector,
    type: item.type,
    id: item.id,
    data: null,
    ...(is.string(source['title']) ? { title: source['title'] } : {}),
    ...(is.string(source['url']) ? { url: source['url'] } : {}),
    ...(is.plainObject(shared) && is.string(shared['type'])
      ? { shared: shared as unknown as NonNullable<MirrorRecord['shared']> }
      : {}),
  }
  return {
    key: `${index}:${item.connector}:${item.type}:${item.id}`,
    record,
    ...(is.nonEmptyString(source['snippet']) ? { snippet: source['snippet'] } : {}),
  }
}

/**
 * The records of a `biscuit_query` result (`data.records`), the hits of a `biscuit_search`
 * result (`data.hits`), or the one record of `biscuit_get_record`. `undefined` when the data
 * has another shape, for example a result that was cut as text.
 */
export function recordsOf(data: unknown): readonly ToolRecord[] | undefined {
  if (!is.plainObject(data)) return undefined
  const list = is.array(data['records']) ? data['records'] : data['hits']
  if (is.array(list)) {
    return list.flatMap((item, index) => toolRecord(item, index) ?? [])
  }
  const one = toolRecord(data, 0)
  return one ? [one] : undefined
}

/** The links of a `biscuit_links` result. `undefined` when the data has another shape. */
export function linksOf(data: unknown): readonly unknown[] | undefined {
  return is.plainObject(data) && is.array(data['links']) ? data['links'] : undefined
}

/** `true` when a query result names a next page. */
export function hasCursor(data: unknown): boolean {
  return is.plainObject(data) && is.nonEmptyString(data['cursor'])
}
