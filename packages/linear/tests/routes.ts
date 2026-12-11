// The routes of the fake Linear service. The tests and the conformance suite share them.
import { graphqlErrors, relayPages, type FakeService } from '@biscuit-ts/test-support'
import {
  ada,
  bot,
  comments,
  cycles,
  grace,
  issues,
  labelArea,
  labelBug,
  labelWorkspace,
  projectApollo,
  projectPlanned,
  projectShared,
  states,
  teamEng,
  teamOps,
  teamSec,
  viewer,
} from './fixtures.js'

type Node = { id: string; identifier?: string }

/** Answers a query of one record by `id`. A missing record is a GraphQL error, as in Linear. */
function byId(items: readonly Node[], what: string) {
  return (call: { variables: Readonly<Record<string, unknown>> }) =>
    items.find(
      item => item.id === call.variables['id'] || item.identifier === call.variables['id'],
    ) ?? graphqlErrors(`Entity not found: ${what}`)
}

export const lists = {
  teams: [teamSec, teamEng, teamOps],
  users: [grace, bot, ada],
  workflowStates: Object.values(states).reverse(),
  issueLabels: [labelArea, labelWorkspace, labelBug],
  cycles,
  projects: [projectApollo, projectShared, projectPlanned],
  issues,
  comments,
}

export function routes(service: FakeService): void {
  service.graphql('Identity', () => viewer)
  service.graphql('Viewer', () => viewer)
  service.graphql('Teams', relayPages(lists.teams))
  service.graphql('Team', byId(lists.teams, 'Team'))
  service.graphql('Users', relayPages(lists.users))
  service.graphql('User', byId(lists.users, 'User'))
  service.graphql('WorkflowStates', relayPages(lists.workflowStates))
  service.graphql('WorkflowState', byId(lists.workflowStates, 'WorkflowState'))
  service.graphql('IssueLabels', relayPages(lists.issueLabels))
  service.graphql('IssueLabel', byId(lists.issueLabels, 'IssueLabel'))
  service.graphql('Cycles', relayPages(lists.cycles))
  service.graphql('Cycle', byId(lists.cycles, 'Cycle'))
  service.graphql('Projects', relayPages(lists.projects))
  service.graphql('Project', byId(lists.projects, 'Project'))
  service.graphql('Issues', relayPages(lists.issues))
  service.graphql('Issue', byId(lists.issues, 'Issue'))
  service.graphql('Comments', relayPages(lists.comments))
  service.graphql('Comment', byId(lists.comments, 'Comment'))
  service.graphql('IssueCreate', call => {
    const input = call.variables['input'] as { title: string; teamId: string }
    return { success: true, issue: { ...issues[0], title: input.title } }
  })
  service.graphql('CommentCreate', call => {
    const input = call.variables['input'] as { body: string }
    return { success: true, comment: { ...comments[0], body: input.body } }
  })
  service.graphql('IssueArchive', () => ({ success: true, lastSyncId: 12, entity: null }))
}
