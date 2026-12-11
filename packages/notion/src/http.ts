import type { ActionContext, HttpClient, HttpRequest, Json } from '@biscuit-ts/core'
import { isNonEmptyString } from '@sindresorhus/is'

/** The `Notion-Version` override of the settings, when the host app set one. */
export function versionOverride(settings: Readonly<Record<string, Json>>): string | undefined {
  const value = settings['notionVersion']
  return isNonEmptyString(value) ? value : undefined
}

/**
 * The HTTP client of a context. With the setting `notionVersion`, each request gets that
 * `Notion-Version` header in place of the default in `connector.headers`.
 */
export function notionHttp(context: Pick<ActionContext, 'http' | 'settings'>): HttpClient {
  const version = versionOverride(context.settings)
  if (version === undefined) return context.http
  return {
    request: <T>(request: HttpRequest) =>
      context.http.request<T>({
        ...request,
        headers: { ...request.headers, 'Notion-Version': version },
      }),
  }
}
