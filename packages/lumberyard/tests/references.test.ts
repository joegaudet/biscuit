import { describe, expect, it } from 'vitest'
import { createLumberyard, DEFAULT_APP_URL, lumberyard } from '../src/index.js'
import { BASE_URL, NOTE_DRAFT, ORG, PRD, T_OPEN } from './fake-lumberyard.js'

function find(connector: typeof lumberyard, text: string) {
  const found: { type: string; id: string }[] = []
  for (const reference of connector.references ?? []) {
    for (const match of text.matchAll(reference.pattern)) {
      const ref = reference.resolve(match as RegExpExecArray)
      if (ref) found.push({ type: ref.type, id: ref.id })
    }
  }
  return found
}

describe('references', () => {
  const own = createLumberyard({ appUrls: [BASE_URL] })

  it('finds a thread link and a note link of a known app URL', () => {
    expect(find(own, `${BASE_URL}/${ORG}/p/${PRD}?section=summary&thread=${T_OPEN}`)).toEqual([
      { type: 'thread', id: T_OPEN },
    ])
    expect(find(own, `(${BASE_URL}/notes/${NOTE_DRAFT})`)).toEqual([
      { type: 'document', id: NOTE_DRAFT },
    ])
  })

  it('finds nothing for a page link with no thread, or for another host', () => {
    expect(find(own, `${BASE_URL}/${ORG}/p/${PRD}`)).toEqual([])
    expect(find(own, `https://other.invalid/${ORG}/notes/${NOTE_DRAFT}`)).toEqual([])
    expect(find(lumberyard, `${BASE_URL}/${ORG}/notes/${NOTE_DRAFT}`)).toEqual([])
  })

  it('knows the planned public app URL by default', () => {
    expect(find(lumberyard, `${DEFAULT_APP_URL}/${ORG}/notes/${NOTE_DRAFT}`)).toEqual([
      { type: 'document', id: NOTE_DRAFT },
    ])
  })
})
