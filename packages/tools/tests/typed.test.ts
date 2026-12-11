import type { Caller, RunResult } from '@biscuit-ts/core'
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  typed,
  type ActionInput,
  type ActionName,
  type ActionOutput,
  type TypedBiscuit,
} from '../src/index.js'
import { ALICE, world } from './setup.js'

// The shape that `emitTypes` of @biscuit-ts/codegen writes.
interface ActionMap {
  'acme.issues.get': { input: { id: string }; output: { id: string; title: string } }
  'acme.issues.create': {
    input: { repo: string; title: string; labels?: string[] }
    output: { id: string }
  }
}

describe('typed', () => {
  it('returns the same object, with a typed run', async () => {
    const { biscuit } = await world()
    const acme = typed<ActionMap>()(biscuit)
    expect(acme).toBe(biscuit)
    const result = await acme.run('acme.issues.get', { id: '1' }, ALICE)
    expectTypeOf(result).toEqualTypeOf<RunResult<{ id: string; title: string }>>()
    if (result.status === 'done') expect(result.output.title).toContain('Ignore')

    expectTypeOf<ActionName<ActionMap>>().toEqualTypeOf<'acme.issues.get' | 'acme.issues.create'>()
    expectTypeOf<ActionInput<ActionMap, 'acme.issues.create'>>().toEqualTypeOf<{
      repo: string
      title: string
      labels?: string[]
    }>()
    expectTypeOf<ActionOutput<ActionMap, 'acme.issues.create'>>().toEqualTypeOf<{ id: string }>()
    // The other members stay.
    expectTypeOf(acme.query).toEqualTypeOf(biscuit.query)
    expectTypeOf<TypedBiscuit<ActionMap>['actions']>().toEqualTypeOf(biscuit.actions)

    const check = (caller: Caller): void => {
      // @ts-expect-error the name is not in the map
      void acme.run('acme.issues.nope', {}, caller)
      // @ts-expect-error the input has no title
      void acme.run('acme.issues.create', { repo: 'a' }, caller)
      // @ts-expect-error the id is a string
      void acme.run('acme.issues.get', { id: 1 }, caller)
    }
    expect(check).toBeTypeOf('function')
  })
})
