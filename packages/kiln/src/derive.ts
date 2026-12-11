import { isArray, isNumber, isString } from '@sindresorhus/is'
import type { Json } from '@biscuit-ts/core'
import { knownKeys, type RepoLinks } from './kiln/links.js'
import type { PullRequest } from './kiln/model.js'
import type { ListKind } from './kiln/queries.js'
import { loadLinks, loadList, type GraphqlCall, type LoadedList } from './load.js'
import { linkViews, stackView, type LinkView, type StackView } from './mapping.js'

export const LIST_KINDS: readonly ListKind[] = ['created', 'review-requests']

export interface DeriveOptions {
  readonly lists: readonly ListKind[]
  readonly maxPages?: number
  /** Read links.json of each repo of the lists, and of `repos`. */
  readonly withLinks: boolean
  /** More repos whose links.json to read, as owner/name. */
  readonly repos?: readonly string[]
  /** `false` leaves out the restack query: each restack need is then unknown. */
  readonly restack?: boolean
  readonly appUrl?: string
}

export interface Derived {
  readonly lists: readonly LoadedList[]
  /** The groups of each list as stacks. A stack of two lists shows one time: the first wins. */
  readonly stacks: readonly StackView[]
  /** The open pull requests of the lists, each one time. */
  readonly pullRequests: readonly PullRequest[]
  /** With `withLinks`: the links of each repo, by owner/name. */
  readonly links?: ReadonlyMap<string, RepoLinks>
  readonly keys?: ReadonlySet<string>
  /** True when a list is not whole: it has more pages, or a pull request that Kiln cannot read. */
  readonly partial: boolean
}

/** Loads the lists, and the links when asked, and builds the stacks. */
export async function derive(graphql: GraphqlCall, options: DeriveOptions): Promise<Derived> {
  const lists: LoadedList[] = []
  for (const kind of options.lists) {
    lists.push(
      await loadList(graphql, kind, {
        ...(options.maxPages === undefined ? {} : { maxPages: options.maxPages }),
        ...(options.restack === undefined ? {} : { restack: options.restack }),
      }),
    )
  }
  const pullRequests = new Map<string, PullRequest>()
  for (const list of lists) {
    for (const pr of list.pullRequests) if (!pullRequests.has(pr.id)) pullRequests.set(pr.id, pr)
  }

  let links: Map<string, RepoLinks> | undefined
  let keys: Set<string> | undefined
  if (options.withLinks) {
    const repos = new Map<string, string>()
    for (const repo of [...[...pullRequests.values()].map(pr => pr.repo), ...(options.repos ?? [])])
      if (!repos.has(repo.toLowerCase())) repos.set(repo.toLowerCase(), repo)
    links = await loadLinks(graphql, [...repos.values()])
    keys = knownKeys(links.values())
  }

  const stacks = new Map<string, StackView>()
  for (const list of lists) {
    for (const group of list.groups) {
      const view = stackView(group, {
        list: list.kind,
        ...(options.appUrl === undefined ? {} : { appUrl: options.appUrl }),
        ...(links && keys ? { links: { repos: links, keys } } : {}),
      })
      if (!stacks.has(view.id)) stacks.set(view.id, view)
    }
  }
  return {
    lists,
    stacks: [...stacks.values()],
    pullRequests: [...pullRequests.values()],
    ...(links && keys ? { links, keys } : {}),
    partial: lists.some(list => list.more || list.unreadable > 0),
  }
}

/** The plan items of each repo whose links.json was read. */
export function derivedLinkViews(derived: Derived): LinkView[] {
  const views: LinkView[] = []
  for (const [repo, links] of derived.links ?? []) {
    if (links.state !== 'ok') continue
    views.push(...linkViews(repo, links.docs, derived.pullRequests, derived.keys))
  }
  return views
}

// ───────────────────────────── Settings ─────────────────────────────

type Settings = Readonly<Record<string, Json>>

/** The setting `lists`: the lists that the mirror reads. Default: `created`. */
export function listsSetting(settings: Settings): ListKind[] {
  const value = settings['lists']
  const lists = isArray(value) ? LIST_KINDS.filter(kind => value.includes(kind)) : []
  return lists.length > 0 ? lists : ['created']
}

/** The setting `repos`: more repos whose links.json the mirror reads. */
export function reposSetting(settings: Settings): string[] {
  const value = settings['repos']
  return isArray(value)
    ? value.filter((repo): repo is string => isString(repo) && /^[^/\s]+\/[^/\s]+$/.test(repo))
    : []
}

export function maxPagesSetting(settings: Settings): number | undefined {
  const value = settings['maxPages']
  return isNumber(value) && Number.isInteger(value) && value > 0 ? value : undefined
}
