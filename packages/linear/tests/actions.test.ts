import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inputIssues, paginate, type Action, type Risk } from '@biscuit-ts/core'
import { harness } from '@biscuit-ts/test-support'
import { buildSchema, parse, validate } from 'graphql'
import { describe, expect, it } from 'vitest'
import {
  DOCUMENTS,
  linear,
  manifest,
  overrides,
  riskOf,
  SECRET_FIELDS,
  skipped,
} from '../src/index.js'
import { issues, SDL } from './fixtures.js'
import { routes } from './routes.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const byName = new Map(manifest.map(operation => [operation.name, operation]))
const action = (name: string): Action => {
  const found = linear.actions.find(candidate => candidate.name === name)
  if (!found) throw new Error(`No action ${name}`)
  return found
}
const withSchema = SDL === undefined ? it.skip : it
if (SDL === undefined) console.warn('SKIPPED: the Linear schema file is not on this machine.')

describe('the generated actions', () => {
  it('has one action for each operation of the schema, less the skipped ones', () => {
    const queries = manifest.filter(operation => operation.operationType === 'query')
    const mutations = manifest.filter(operation => operation.operationType === 'mutation')
    expect(queries).toHaveLength(167)
    expect(mutations).toHaveLength(351 - Object.keys(skipped).length)
    expect(linear.actions).toHaveLength(manifest.length)
    expect(new Set(manifest.map(operation => operation.name)).size).toBe(manifest.length)
  })

  it('names the actions as codegen does', () => {
    for (const name of ['linear.issue.create', 'linear.issues.list', 'linear.comment.create']) {
      expect(byName.has(name), name).toBe(true)
    }
  })

  it('excludes in the codegen config exactly the operations of `skipped`', () => {
    const config = JSON.parse(readFileSync(join(root, 'biscuit.codegen.json'), 'utf8')) as {
      graphql: { exclude: string[] }
    }
    expect([...config.graphql.exclude].sort()).toEqual(Object.keys(skipped).sort())
    for (const reason of Object.values(skipped)) expect(reason.length).toBeGreaterThan(20)
    for (const operation of Object.keys(skipped)) {
      expect(manifest.some(candidate => candidate.operation === operation)).toBe(false)
    }
  })

  withSchema('is current with the schema file (codegen --check)', () => {
    const bin = join(root, 'node_modules', '.bin', 'biscuit-codegen')
    const out = execFileSync(bin, ['--check'], { cwd: root, encoding: 'utf8' })
    expect(out).toContain('current')
  })

  withSchema('has documents that are valid for the schema, each one', () => {
    const schema = buildSchema(SDL as string)
    const bad: string[] = []
    for (const operation of manifest) {
      const errors = validate(schema, parse(operation.document))
      if (errors.length > 0) bad.push(`${operation.name}: ${errors[0]?.message}`)
    }
    for (const [name, document] of Object.entries(DOCUMENTS)) {
      const errors = validate(schema, parse(document))
      if (errors.length > 0) bad.push(`DOCUMENTS.${name}: ${errors[0]?.message}`)
    }
    expect(bad).toEqual([])
  })

  it('selects no secret field in a document or an output schema', () => {
    const line = new RegExp(`^\\s*(${SECRET_FIELDS.join('|')})\\s*$`, 'm')
    for (const operation of manifest) {
      expect(line.test(operation.document), operation.name).toBe(false)
      const output = JSON.stringify(operation.output ?? {})
      for (const field of SECRET_FIELDS) {
        expect(output.includes(`"${field}"`), `${operation.name} output`).toBe(false)
      }
    }
    // The field was there before the review: the rule did the work.
    expect(byName.get('linear.webhooks.list')?.document).toContain('resourceTypes')
  })
})

describe('risk', () => {
  it('gives each query `read` and no mutation `read`', () => {
    for (const operation of manifest) {
      if (operation.operationType === 'query') expect(operation.risk, operation.name).toBe('read')
      else expect(operation.risk, operation.name).not.toBe('read')
    }
  })

  it('counts the actions of each risk', () => {
    const counts: Record<Risk, number> = { read: 0, write: 0, destructive: 0, public: 0 }
    for (const operation of manifest) counts[operation.risk] += 1
    expect(counts).toMatchInlineSnapshot(`
      {
        "destructive": 94,
        "public": 21,
        "read": 167,
        "write": 229,
      }
    `)
  })

  it('labels what other people see as public', () => {
    for (const name of [
      'linear.comment.create',
      'linear.comment.update',
      'linear.project.updateCreate',
      'linear.initiative.updateCreate',
      'linear.reaction.create',
      'linear.organization.inviteCreate',
      'linear.agentActivity.create',
    ]) {
      expect(byName.get(name)?.risk, name).toBe('public')
    }
  })

  it('labels deletes and changes that cannot be undone as destructive', () => {
    for (const name of [
      'linear.issue.delete',
      'linear.issue.archive',
      'linear.comment.delete',
      'linear.team.delete',
      'linear.user.suspend',
      'linear.logout.run',
      'linear.customer.merge',
      'linear.emailIntakeAddress.rotate',
    ]) {
      expect(byName.get(name)?.risk, name).toBe('destructive')
    }
  })

  it('labels a label removal and a plain update as write', () => {
    for (const name of [
      'linear.issue.removeLabel',
      'linear.issue.update',
      'linear.issue.create',
      'linear.organization.cancelDelete',
    ]) {
      expect(byName.get(name)?.risk, name).toBe('write')
    }
  })

  it('agrees with the rules for each reviewed override', () => {
    for (const [name, override] of Object.entries(overrides)) {
      const operation = byName.get(name)
      expect(operation, name).toBeDefined()
      if (!operation) continue
      const generated = operation.operationType === 'query' ? 'read' : 'write'
      const byRule = riskOf(operation.field, generated)
      // A reviewed `destructive` can come from the name rule of codegen.
      if (override.risk !== 'destructive') expect(byRule, name).toBe(override.risk)
      expect(operation.risk, name).toBe(override.risk)
    }
  })
})

describe('the reviewed overrides', () => {
  it('reviews between 20 and 50 actions', () => {
    const count = Object.keys(overrides).length
    expect(count).toBeGreaterThanOrEqual(20)
    expect(count).toBeLessThanOrEqual(50)
    expect(manifest.filter(operation => operation.generated === false)).toHaveLength(count)
  })

  it('gives each a title, a description for a model, and `generated: false`', () => {
    for (const name of Object.keys(overrides)) {
      const operation = byName.get(name)
      expect(operation?.generated, name).toBe(false)
      expect(operation?.title.length, name).toBeGreaterThan(5)
      expect(operation?.description.length, name).toBeGreaterThan(40)
    }
  })

  it('keeps only the variables of a hand-made document in the input', () => {
    const list = byName.get('linear.issues.list')
    expect(Object.keys(list?.input['properties'] as object).sort()).toEqual([
      'after',
      'filter',
      'first',
      'includeArchived',
      'orderBy',
    ])
    expect(list?.output).toBeUndefined()
    const create = byName.get('linear.project.create')
    expect(Object.keys(create?.input['properties'] as object)).toEqual(['input'])
    expect(create?.input['required']).toEqual(['input'])
  })

  it('selects the related objects of an issue', () => {
    const document = byName.get('linear.issue.get')?.document ?? ''
    for (const part of [
      'state {',
      'assignee {',
      'team {',
      'labels(first: 25)',
      'project {',
      'cycle {',
    ]) {
      expect(document, part).toContain(part)
    }
  })

  it('pages each reviewed list with the Relay cursor', () => {
    for (const name of [
      'linear.issues.list',
      'linear.comments.list',
      'linear.projects.list',
      'linear.teams.list',
      'linear.users.list',
      'linear.cycles.list',
      'linear.issueLabels.list',
      'linear.workflowStates.list',
      // The schema does not reveal this one: the type is not a `*Connection`.
      'linear.searchIssues.get',
    ]) {
      expect(byName.get(name)?.pagination, name).toEqual({
        style: 'cursor',
        cursorParam: 'after',
        nextPath: 'pageInfo.endCursor',
        itemsPath: 'nodes',
        hasMorePath: 'pageInfo.hasNextPage',
      })
    }
  })

  it('accepts the inputs that the descriptions show', () => {
    const samples: Record<string, unknown[]> = {
      'linear.issues.list': [
        { filter: { team: { key: { eq: 'ENG' } } } },
        { filter: { assignee: { isMe: { eq: true } } }, orderBy: 'updatedAt' },
        { filter: { state: { type: { eq: 'started' } } }, first: 10, after: 'c' },
        { filter: { updatedAt: { gt: '2026-01-01T00:00:00Z' } }, includeArchived: true },
        { filter: { project: { id: { eq: 'p' } } } },
      ],
      'linear.comments.list': [{ filter: { issue: { id: { eq: 'i' } } } }],
      'linear.projects.list': [
        { filter: { name: { containsIgnoreCase: 'billing' } } },
        { filter: { status: { type: { eq: 'started' } } } },
      ],
      'linear.users.list': [
        { filter: { email: { eq: 'ada@example.com' } }, includeDisabled: true },
        { filter: { name: { containsIgnoreCase: 'ada' } } },
      ],
      'linear.workflowStates.list': [{ filter: { team: { id: { eq: 't' } } } }],
      'linear.issueLabels.list': [{ filter: { name: { eqIgnoreCase: 'bug' } } }],
      'linear.cycles.list': [{ filter: { team: { id: { eq: 't' } }, isActive: { eq: true } } }],
      'linear.searchIssues.get': [{ term: 'login', includeComments: true, teamId: 't' }],
      'linear.issue.create': [
        { input: { teamId: 't', title: 'Bug', description: 'Text', priority: 2, labelIds: ['l'] } },
      ],
      'linear.issue.update': [
        { id: 'ENG-42', input: { stateId: 's', assigneeId: null, addedLabelIds: ['l'] } },
      ],
      'linear.comment.create': [{ input: { issueId: 'ENG-42', body: 'Hi', parentId: 'c' } }],
      'linear.comment.get': [{ id: 'c' }, { hash: 'abc' }],
      'linear.reaction.create': [{ input: { emoji: '+1', commentId: 'c' } }],
      'linear.issueRelation.create': [
        { input: { issueId: 'a', relatedIssueId: 'b', type: 'blocks' } },
      ],
      'linear.project.updateCreate': [
        { input: { projectId: 'p', body: 'On track.', health: 'onTrack' } },
      ],
      'linear.project.create': [{ input: { name: 'Apollo', teamIds: ['t'], leadId: 'u' } }],
      'linear.issue.archive': [{ id: 'ENG-42', trash: true }],
      'linear.issue.delete': [{ id: 'ENG-42', permanentlyDelete: false }],
      'linear.attachment.linkURL': [{ issueId: 'ENG-42', url: 'https://x.test', title: 'PR' }],
      'linear.issueLabel.create': [{ input: { name: 'Bug', teamId: 't', color: '#eb5757' } }],
      'linear.comment.resolve': [{ id: 'c', resolvingCommentId: 'd' }],
    }
    for (const [name, inputs] of Object.entries(samples)) {
      for (const input of inputs) {
        expect(inputIssues(action(name), input), `${name} ${JSON.stringify(input)}`).toEqual([])
      }
    }
    // An unknown variable is refused before a request.
    expect(inputIssues(action('linear.issues.list'), { last: 3 })).not.toEqual([])
  })
})

describe('running the actions', () => {
  const service = SDL === undefined ? {} : { graphqlSchema: SDL }

  it('lists issues with the hand-made document and pages them', async () => {
    const h = await harness(linear, { routes, serviceOptions: service })
    const pages: { nodes: { identifier: string }[] }[] = []
    for await (const page of paginate(action('linear.issues.list') as never, h.context(), {
      first: 2,
    })) {
      pages.push(page as never)
    }
    expect(pages.map(page => page.nodes.map(node => node.identifier))).toEqual([
      ['ENG-46', 'ENG-45'],
      ['ENG-44', 'ENG-43'],
      ['ENG-42'],
    ])
    const [first] = h.service.requests
    expect(first?.url.href).toBe('https://api.linear.app/graphql')
    expect(first?.graphql?.variables).toEqual({ first: 2 })
    h.verify()
  })

  it('reads an issue by its key, with the related objects', async () => {
    const h = await harness(linear, { routes, serviceOptions: service })
    const issue = await h.run<Record<string, unknown>>('linear.issue.get', { id: 'ENG-42' })
    expect(issue).toMatchObject({
      identifier: 'ENG-42',
      state: { name: 'In Progress', type: 'started' },
      team: { key: 'ENG' },
      assignee: { name: 'Ada Lovelace' },
      labels: { nodes: [{ name: 'Bug' }] },
      project: { name: 'Apollo' },
      cycle: { number: 12 },
    })
    h.verify()
  })

  it('creates an issue and a comment through the policy', async () => {
    const h = await harness(linear, { routes, serviceOptions: service })
    const created = await h.run<{ success: boolean; issue: { title: string } }>(
      'linear.issue.create',
      { input: { teamId: 'team-eng', title: 'New bug' } },
    )
    expect(created).toMatchObject({ success: true, issue: { title: 'New bug' } })
    const commented = await h.run<{ comment: { body: string } }>('linear.comment.create', {
      input: { issueId: issues[4]?.id, body: 'Shipped.' },
    })
    expect(commented.comment.body).toBe('Shipped.')
    const sent = h.service.requests.at(-1)?.graphql
    expect(sent?.operationType).toBe('mutation')
    expect(sent?.variables).toEqual({ input: { issueId: 'issue-42', body: 'Shipped.' } })
    h.verify()
  })

  it('refuses a write with no policy, and asks a person when the policy says so', async () => {
    const none = await harness(linear, { routes, policy: null })
    await expect(
      none.run('linear.comment.create', { input: { issueId: 'ENG-42', body: 'x' } }),
    ).rejects.toMatchObject({ code: 'NO_POLICY' })
    const asks = await harness(linear, {
      routes,
      policy: {
        approveWrite: ({ action: meta }) =>
          meta.risk === 'public' ? { decision: 'ask' } : { decision: 'run' },
        filterQuery: () => ({}),
      },
    })
    const result = await asks.runResult('linear.comment.create', {
      input: { issueId: 'ENG-42', body: 'x' },
    })
    expect(result.status).toBe('pending')
    expect(asks.service.requests).toHaveLength(0)
  })

  it('turns a GraphQL error into an UPSTREAM error', async () => {
    const h = await harness(linear, { routes })
    await expect(h.run('linear.issue.get', { id: 'ENG-999' })).rejects.toMatchObject({
      code: 'UPSTREAM',
      details: { errors: [{ message: 'Entity not found: Issue' }] },
    })
  })
})
