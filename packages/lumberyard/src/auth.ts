// Auth. Lumberyard has one kind of machine credential: a read-only agent API token
// (`kb_…`, made with `npm run token -- <name>`, listed by its sha256 in `KB_API_TOKENS`).
// It reads `GET /api/threads`, `GET /api/documents` and `GET /api/documents/:id` of the
// configured tenant. It never writes and never opens Dovetail.
import { isArray, isPlainObject, isString } from '@sindresorhus/is'
import {
  BiscuitError,
  type AuthContext,
  type Connection,
  type Credentials,
  type Identity,
  type Json,
  type TokenSpec,
} from '@biscuit-ts/core'

export interface LumberyardSettings {
  /** The origin of the Lumberyard server, for example `https://lumberyard.example.com`. */
  readonly baseUrl?: string
  /**
   * The slug of the configured tenant (`KB_TENANT`), for the links to the app. With no slug,
   * a link has no team segment and Lumberyard redirects it.
   */
  readonly org?: string
}

function text(value: unknown): string | undefined {
  return isString(value) && value.trim() !== '' ? value.trim() : undefined
}

/** Checks the base URL and returns its origin. Lumberyard serves the API and the app from one origin. */
export function normalizeBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new BiscuitError('CONFIG', 'Lumberyard: the setting `baseUrl` is not a URL.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new BiscuitError(
      'CONFIG',
      'Lumberyard: the setting `baseUrl` must be an http or https URL.',
    )
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new BiscuitError(
      'CONFIG',
      'Lumberyard: the setting `baseUrl` must have no user, password, query or fragment.',
    )
  }
  if (url.pathname.replace(/\/+$/, '') !== '') {
    throw new BiscuitError(
      'CONFIG',
      'Lumberyard: the setting `baseUrl` is the origin of the server, with no path.',
    )
  }
  return url.origin
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/

/** The base URL of a connection, from `connection.meta.baseUrl`. */
export function baseUrlOf(connection: Connection): string {
  const value = connection.meta.baseUrl
  if (!isString(value) || value === '') {
    throw new BiscuitError(
      'CONFIG',
      'Lumberyard: the connection has no `meta.baseUrl`. Set the connector setting `baseUrl` and connect again.',
    )
  }
  return value
}

async function identify(context: AuthContext, credentials: Credentials): Promise<Identity> {
  const settings = context.settings as LumberyardSettings & Readonly<Record<string, Json>>
  const rawBase = text(credentials.extra?.baseUrl) ?? text(settings.baseUrl)
  if (!rawBase) {
    throw new BiscuitError(
      'CONFIG',
      'Lumberyard: set `baseUrl` to the origin of the Lumberyard server. Use the connector settings, or the `settings` of the connection.',
    )
  }
  const baseUrl = normalizeBaseUrl(rawBase)
  const org = text(settings.org)?.toLowerCase()
  if (org !== undefined && !SLUG.test(org)) {
    throw new BiscuitError('CONFIG', 'Lumberyard: the setting `org` is not a team slug.')
  }
  if (!credentials.accessToken) {
    throw new BiscuitError('INVALID_INPUT', 'Lumberyard: the token is missing.')
  }

  // No route says who a token is: `GET /api/me` needs a browser session. A list that only a
  // reader gets proves the token: 401 means that the server does not know it.
  let response: Response
  try {
    response = await context.fetch(`${baseUrl}/api/documents`, {
      headers: {
        accept: 'application/vnd.api+json',
        authorization: `Bearer ${credentials.accessToken}`,
      },
    })
  } catch {
    throw new BiscuitError('UPSTREAM', 'Lumberyard: GET /api/documents got no response.')
  }
  if (response.status === 401 || response.status === 403) {
    throw new BiscuitError(
      'NEEDS_REAUTH',
      'Lumberyard: the server refused the token. Add its entry to `KB_API_TOKENS` of the server.',
      { status: response.status },
    )
  }
  const body: unknown = response.ok ? await response.json().catch(() => undefined) : undefined
  if (!isPlainObject(body) || !isArray(body.data)) {
    throw new BiscuitError(
      'UPSTREAM',
      `Lumberyard: GET /api/documents answered ${response.status}, or not a JSON:API list. Check the setting \`baseUrl\`.`,
      { status: response.status },
    )
  }

  // The name of the knowledge base, from the public index. It is only a label.
  let name: string | undefined
  try {
    const index = await context.fetch(`${baseUrl}/api/index`, {
      headers: { accept: 'application/json' },
    })
    const value: unknown = index.ok ? await index.json() : undefined
    if (isPlainObject(value)) name = text(value.name)
  } catch {
    name = undefined
  }

  const { host } = new URL(baseUrl)
  return {
    account: host,
    accountLabel: name ? `${name} (${host})` : host,
    // What the token can do. Lumberyard has no scopes: this is the fixed right of an agent token.
    scopes: ['threads:read', 'documents:read'],
    meta: { baseUrl, ...(org ? { org } : {}) },
  }
}

export const tokenAuth: TokenSpec = {
  type: 'token',
  kind: 'install',
  label: 'A read-only agent API token of Lumberyard (kb_…)',
  secrets: [],
  identify,
}
