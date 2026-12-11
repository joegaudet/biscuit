// Which list of a request holds which resource. The sink needs it for a remove: the cache
// keeps a removed record in the list of each request that had it.
import type { ResourceIdentifier } from './names.js'

const lists = new WeakMap<object, Map<string, Set<string>>>()
const keyOf = (resource: ResourceIdentifier): string => JSON.stringify([resource.type, resource.id])

/** Remembers the resources of the list of a request. A new answer replaces the old one. */
export function rememberDocument(
  store: object,
  url: string,
  document: { readonly data: readonly ResourceIdentifier[] | ResourceIdentifier },
): void {
  if (!Array.isArray(document.data)) return
  let known = lists.get(store)
  if (!known) lists.set(store, (known = new Map()))
  known.set(url, new Set((document.data as readonly ResourceIdentifier[]).map(keyOf)))
}

/** The URLs of the lists that hold the resource. It takes the resource out of each one. */
export function forgetResource(store: object, resource: ResourceIdentifier): string[] {
  const key = keyOf(resource)
  const urls: string[] = []
  for (const [url, resources] of lists.get(store) ?? []) {
    if (resources.delete(key)) urls.push(url)
  }
  return urls
}
