import {
  parseSharedResourceId,
  resourceType,
  sharedResourceId,
  sharedResourceType,
} from '@biscuit-ts/dovetail/names'
import { describe, expect, test } from 'vitest'

import {
  nativeIdentifier,
  nativeType,
  parseResourceId,
  resourceId,
  sharedIdentifier,
  sharedType,
} from '../src/index.js'
import { everything } from './-helpers.js'

describe('names', () => {
  test('the types are the types of Dovetail', () => {
    expect(sharedType('work-item')).toBe('biscuit-work-item')
    expect(sharedType('work-item')).toBe(sharedResourceType('work-item'))
    expect(nativeType('github', 'pull_request')).toBe('biscuit-github-pull-request')
    expect(nativeType('linear', 'workflow_state')).toBe(resourceType('linear', 'workflow_state'))
  })

  test('the id of each fixture is the id of Dovetail, and it reads back', () => {
    for (const record of everything) {
      const ref = { connector: record.connector, type: record.type, id: record.id }
      expect(resourceId(ref)).toBe(sharedResourceId(ref))
      expect(parseResourceId(resourceId(ref))).toEqual(ref)
      expect(parseSharedResourceId(resourceId(ref))).toEqual(ref)
    }
  })

  test('an id with separators reads back', () => {
    const refs = [
      { connector: 'linear', type: 'issue', id: 'ENG-42' },
      { connector: 'chat', type: 'thread', id: 'C1:1700000000.000100' },
      { connector: 'forge', type: 'repository', id: 'acme/web#7 %3A :: \n x' },
      { connector: 'odd:name', type: 'a%b:c', id: ':' },
      { connector: 'x', type: 'y%3A', id: '%' },
    ]
    for (const ref of refs) expect(parseResourceId(resourceId(ref))).toEqual(ref)
    expect(resourceId(refs[3]!)).toBe('odd%3Aname:a%25b%3Ac::')
    expect(new Set(refs.map(resourceId)).size).toBe(refs.length)
  })

  test('a text that is no id gives undefined', () => {
    for (const text of ['', 'linear', 'linear:issue', 'linear:issue:', ':issue:1', 'a%zz:b:c']) {
      expect(parseResourceId(text)).toBeUndefined()
    }
  })

  test('identifiers', () => {
    const ref = { connector: 'linear', type: 'issue', id: 'ENG-42' }
    expect(sharedIdentifier(ref, 'work-item')).toEqual({
      type: 'biscuit-work-item',
      id: 'linear:issue:ENG-42',
    })
    expect(nativeIdentifier(ref)).toEqual({ type: 'biscuit-linear-issue', id: 'ENG-42' })
  })
})
