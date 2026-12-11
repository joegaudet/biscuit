// `nativeSchema` on the native types of Linear, in a real store.
import type { Json, JsonSchema } from '@biscuit-ts/core'
import { linear } from '@biscuit-ts/linear'
import { Shape, ShapeArray } from '@millwork-ts/core'
import { describe, expect, test } from 'vitest'

import {
  BiscuitDate,
  applyUpsert,
  inferJsonSchema,
  nativeSchema,
  nativeSchemas,
  queryRecords,
} from '../src/index.js'
import { comments, issues, mirror, project, stored, team, users, warpDrive } from './-helpers.js'

type Fields = { kind: string; name: string; type?: string; options?: Record<string, unknown> }[]
const fieldsOf = (schema: { fields: unknown }): Fields => schema.fields as Fields
const field = (schema: { fields: unknown }, name: string) =>
  fieldsOf(schema).find(item => item.name === name)

/** One sample `data` for each native type of Linear that the fixtures have. */
const samples: Record<string, Json> = {
  // Two issues in one sample: a field that the sample does not have is not in the schema,
  // and only the closed issue has `completedAt`.
  issue: { ...(issues[1]!.data as object), ...(issues[0]!.data as object) },
  comment: comments[0]!.data,
  project: project.data,
  team: team.data,
  user: users[0]!.data,
}

interface NativeIssue {
  id: string
  nativeId: string
  identifier: string
  title: string
  priority: number
  trashed: boolean
  url: string
  createdAt: Date
  updatedAt: Date
  startedAt: Date
  completedAt: Date | undefined
  previousIdentifiers: string[]
  state: Shape & { id: string; name: string; type: string }
  team: Shape & { key: string }
  cycle: Shape & { number: number; startsAt: Date }
  labels: ShapeArray<Shape & { id: string; name: string }>
}

describe('nativeSchema', () => {
  test('each native type of Linear gets a schema. Linear gives no JSON Schema, so it has the record fields only', () => {
    expect(linear.types.every(type => type.schema === undefined)).toBe(true)
    const schemas = nativeSchemas(linear)
    expect(schemas.map(schema => schema.type)).toEqual([
      'biscuit-linear-issue',
      'biscuit-linear-comment',
      'biscuit-linear-project',
      'biscuit-linear-team',
      'biscuit-linear-user',
      'biscuit-linear-cycle',
      'biscuit-linear-issue-label',
      'biscuit-linear-workflow-state',
    ])
    for (const schema of schemas) {
      expect(fieldsOf(schema).map(item => item.name)).toEqual(
        expect.arrayContaining(['url', 'title', 'updatedAt']),
      )
      expect(field(schema, 'updatedAt')?.type).toBe('biscuit:datetime')
      expect(field(schema, 'identifier')).toBeUndefined()
    }
  })

  test('a sample of the Linear record functions gives scalars, dates and shapes', () => {
    const schema = nativeSchema('linear', linear.types[0]!, { sample: samples.issue! })
    expect(schema.type).toBe('biscuit-linear-issue')
    expect(field(schema, 'nativeId')).toEqual({ kind: 'field', name: 'nativeId' })
    expect(field(schema, 'id')).toBeUndefined()
    expect(field(schema, 'identifier')).toEqual({ kind: 'field', name: 'identifier' })
    expect(field(schema, 'priority')).toEqual({ kind: 'field', name: 'priority' })
    expect(field(schema, 'createdAt')?.type).toBe('biscuit:datetime')
    expect(field(schema, 'startedAt')?.type).toBe('biscuit:datetime')
    // `dueDate` is a date with no time: it stays text.
    expect(field(schema, 'dueDate')).toEqual({ kind: 'field', name: 'dueDate' })
    expect(field(schema, 'state')).toMatchObject({
      type: 'millwork:shape',
      options: { shape: 'biscuit-linear-issue.state' },
    })
    expect(field(schema, 'labels')).toMatchObject({
      type: 'millwork:shape',
      options: { shape: 'biscuit-linear-issue.labels[]', array: true, key: 'id' },
    })
    // A list of text stays raw JSON.
    expect(field(schema, 'previousIdentifiers')).toEqual({
      kind: 'field',
      name: 'previousIdentifiers',
    })
    // The same call again gives the same shape classes, with no error of the registry.
    expect(nativeSchema('linear', linear.types[0]!, { sample: samples.issue! })).toEqual(schema)
    // Another sample for the same type gets a shape with another name.
    const other = nativeSchema('linear', linear.types[0]!, { sample: { state: { other: 1 } } })
    expect(field(other, 'state')?.options?.shape).toBe('biscuit-linear-issue.state#2')
  })

  test('a query of a native type gives typed records in a real store', async () => {
    const { client } = await mirror()
    const store = warpDrive(client, { schemas: nativeSchemas(linear, { samples }) })
    const { content } = await store.request(
      queryRecords<NativeIssue>({
        connectors: ['linear'],
        type: 'issue',
        ids: ['ENG-46', 'ENG-45'],
      }),
    )
    const issue = content.data.find(item => item.identifier === 'ENG-46')!
    expect(issue.id).toBe('ENG-46')
    expect(issue.nativeId).toBe('issue-46')
    expect(issue.title).toBe('Fix login 46')
    expect(issue.priority).toBe(2)
    expect(issue.trashed).toBe(false)
    expect(issue.previousIdentifiers).toEqual([])
    expect(issue.createdAt).toBeInstanceOf(BiscuitDate)
    expect(issue.startedAt.toISOString()).toBe('2026-11-02T08:00:00.000Z')
    expect(issue.updatedAt.toISOString()).toBe('2026-11-11T08:00:00.000Z')
    expect(issue.completedAt).toBeUndefined()
    // WarpDrive throws for a field that the schema does not have: the sample had no `parentId`.
    expect(() => (issue as unknown as { parentId: string }).parentId).toThrow(
      /No field named parentId/,
    )
    expect(issue.state).toBeInstanceOf(Shape)
    expect(issue.state.name).toBe('In Progress')
    expect(issue.state.type).toBe('started')
    expect(issue.state).toBe(issue.state)
    expect(issue.team.key).toBe('ENG')
    expect(issue.cycle.number).toBe(12)
    expect(issue.cycle.startsAt.toISOString()).toBe('2026-11-12T00:00:00.000Z')
    expect(issue.labels).toBeInstanceOf(ShapeArray)
    expect([...issue.labels].map(label => label.name)).toEqual(['Bug'])
    const done = content.data.find(item => item.identifier === 'ENG-45')!
    expect(done.completedAt?.toISOString()).toBe('2026-11-24T08:00:00.000Z')

    // The sink writes the native and the shared resource of one record.
    expect(
      applyUpsert(
        store,
        stored({ ...issues[0]!, data: { ...(issues[0]!.data as object), priority: 1 } }),
      ),
    ).toEqual([
      { type: 'biscuit-linear-issue', id: 'ENG-46' },
      { type: 'biscuit-work-item', id: 'linear:issue:ENG-46' },
    ])
    expect(issue.priority).toBe(1)

    // A user: a native `id` reads as `nativeId`, and the id of the resource is the record id.
    const people = await store.request(
      queryRecords<{ id: string; nativeId: string; email: string; admin: boolean }>({
        connectors: ['linear'],
        type: 'user',
        ids: ['user-ada'],
      }),
    )
    expect(people.content.data[0]).toMatchObject({
      id: 'user-ada',
      nativeId: 'user-ada',
      email: 'ada@example.com',
      admin: true,
    })
  })

  test('a JSON Schema: formats, nullable types, a local $ref, lists and what stays raw', () => {
    // Hand-made for this test, in the draft 2020-12 subset that `JsonSchema` of core names.
    const schema: JsonSchema = {
      type: 'object',
      $defs: {
        user: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            login: { type: 'string' },
            manager: { $ref: '#/$defs/user' },
          },
        },
      },
      properties: {
        id: { type: 'integer' },
        type: { type: 'string' },
        number: { type: 'integer' },
        draft: { type: ['boolean', 'null'] },
        title: { type: 'string' },
        merged_at: { type: ['string', 'null'], format: 'date-time' },
        closed_at: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] },
        due_on: { type: 'string', format: 'date' },
        user: { $ref: '#/$defs/user' },
        head: {
          type: 'object',
          properties: {
            ref: { type: 'string' },
            pushed_at: { type: 'string', format: 'date-time' },
          },
        },
        reviewers: { type: 'array', items: { $ref: '#/$defs/user' } },
        commits: {
          type: 'array',
          items: { type: 'object', properties: { sha: { type: 'string' } } },
        },
        labels: { type: 'array', items: { type: 'string' } },
        meta: { type: 'object', additionalProperties: { type: 'string' } },
        either: { oneOf: [{ type: 'string' }, { type: 'number' }] },
        tracked: { type: 'object', properties: { changes: { type: 'number' } } },
        remote: { $ref: 'https://example.com/schema.json' },
      },
    }
    const made = nativeSchema('forge', { name: 'pull_request', schema })
    expect(made.type).toBe('biscuit-forge-pull-request')
    const kinds = Object.fromEntries(
      fieldsOf(made)
        .filter(item => item.kind === 'field')
        .map(item => [
          item.name,
          item.type === 'millwork:shape'
            ? item.options?.array
              ? 'shapes'
              : 'shape'
            : (item.type ?? item.kind),
        ]),
    )
    expect(kinds).toEqual({
      url: 'field',
      title: 'field',
      updatedAt: 'biscuit:datetime',
      nativeId: 'field',
      nativeType: 'field',
      number: 'field',
      draft: 'field',
      merged_at: 'biscuit:datetime',
      closed_at: 'biscuit:datetime',
      due_on: 'field',
      user: 'shape',
      head: 'shape',
      reviewers: 'shapes',
      commits: 'shapes',
      labels: 'field',
      meta: 'field',
      either: 'field',
      // `changes` is a member of a Millwork shape, so this object stays raw.
      tracked: 'field',
      remote: 'field',
    })
    expect(field(made, 'reviewers')?.options).toMatchObject({ key: 'id' })
    expect(field(made, 'commits')?.options).not.toHaveProperty('key')
  })

  test('the schema of a JSON Schema reads a record in a real store', async () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        full_name: { type: 'string' },
        pushed_at: { type: 'string', format: 'date-time' },
        owner: {
          type: 'object',
          properties: {
            login: { type: 'string' },
            created_at: { type: 'string', format: 'date-time' },
          },
        },
      },
    }
    const { client } = await mirror([])
    const store = warpDrive(client, {
      schemas: [nativeSchema('forge', { name: 'repository', schema })],
    })
    applyUpsert(
      store,
      stored({
        connector: 'forge',
        type: 'repository',
        id: 'acme/web',
        data: {
          id: 99,
          full_name: 'acme/web',
          pushed_at: '2026-11-21T12:00:00Z',
          owner: { login: 'acme', created_at: '2020-01-01T00:00:00Z' },
          extra: 1,
        },
        title: 'acme/web',
      }),
    )
    const repo = store.peekRecord<{
      nativeId: number
      full_name: string
      title: string
      pushed_at: Date
      owner: { login: string; created_at: Date }
    }>({ type: 'biscuit-forge-repository', id: 'acme/web' } as never)!
    expect(repo.nativeId).toBe(99)
    expect(repo.full_name).toBe('acme/web')
    expect(repo.title).toBe('acme/web')
    expect(repo.pushed_at.toISOString()).toBe('2026-11-21T12:00:00.000Z')
    expect(repo.owner.login).toBe('acme')
    expect(repo.owner.created_at.toISOString()).toBe('2020-01-01T00:00:00.000Z')
  })

  test('inferJsonSchema', () => {
    expect(
      inferJsonSchema({
        a: 'x',
        b: 1,
        c: true,
        d: null,
        e: '2026-11-01T10:00:00.000Z',
        f: [{ g: 1 }],
        h: [],
      }),
    ).toEqual({
      type: 'object',
      properties: {
        a: { type: 'string' },
        b: { type: 'number' },
        c: { type: 'boolean' },
        d: {},
        e: { type: 'string', format: 'date-time' },
        f: { type: 'array', items: { type: 'object', properties: { g: { type: 'number' } } } },
        h: { type: 'array' },
      },
    })
  })
})
