import { graphqlAction, type ActionContext } from '@biscuit-ts/core'

/**
 * Runs a GraphQL document of the connector and returns `data[field]`.
 * A response with `errors` throws `BiscuitError('UPSTREAM')`, as each generated action does.
 */
export async function gql<T = unknown>(
  context: ActionContext,
  document: string,
  field: string,
  variables: Readonly<Record<string, unknown>> = {},
): Promise<T> {
  const action = graphqlAction({
    kind: 'graphql',
    name: `linear.${field}.internal`,
    connector: 'linear',
    title: field,
    description: '',
    risk: 'read',
    operationType: 'query',
    document,
    field,
    input: { type: 'object' },
  })
  return (await action.run(context, variables)) as T
}
