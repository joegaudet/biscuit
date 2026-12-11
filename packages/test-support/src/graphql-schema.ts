// Checks a GraphQL request and its fixture data against a schema. It needs the `graphql`
// package, which is an optional peer dependency. It is loaded only when a schema is given.
import { isString } from '@sindresorhus/is'
import type { GraphQLSchema } from 'graphql'

export interface GraphqlValidator {
  check(input: {
    query: string
    variables: Readonly<Record<string, unknown>>
    operationName: string | undefined
    /** The fixture data, by field name: `{ issues: { nodes: [...] } }`. */
    data: Readonly<Record<string, unknown>>
  }): Promise<{ violations: string[]; data: unknown }>
}

/**
 * Makes the validator from SDL text or from a `GraphQLSchema`.
 *
 * The check runs the document over the fixture data with the default resolvers. So a field
 * that the schema does not have, a wrong variable, a missing non-null field or a bad enum
 * value all fail. The response holds only the fields that the document selects.
 */
export async function createGraphqlValidator(schema: unknown): Promise<GraphqlValidator> {
  const graphql = await import('graphql').catch((error: unknown) => {
    throw new Error('fake-service: install the "graphql" package to check against a schema.', {
      cause: error,
    })
  })
  const built: GraphQLSchema = isString(schema)
    ? graphql.buildSchema(schema)
    : (schema as GraphQLSchema)

  return {
    async check({ query, variables, operationName, data }) {
      let document
      try {
        document = graphql.parse(query)
      } catch (error) {
        return { violations: [`document: ${(error as Error).message}`], data: undefined }
      }
      const invalid = graphql.validate(built, document)
      if (invalid.length > 0) {
        return {
          violations: invalid.slice(0, 5).map(error => `document: ${error.message}`),
          data: undefined,
        }
      }
      const result = await graphql.execute({
        schema: built,
        document,
        rootValue: data,
        variableValues: { ...variables },
        ...(operationName === undefined ? {} : { operationName }),
      })
      const violations = (result.errors ?? []).slice(0, 5).map(error => {
        const at = error.path ? ` at ${error.path.join('.')}` : ''
        return `${error.path ? 'response' : 'request'}${at}: ${error.message}`
      })
      return { violations, data: result.data }
    },
  }
}
