import type { Action, ActionContext, OperationManifest, RestOperation } from '@biscuit-ts/core'
import { restAction, restRequest } from '@biscuit-ts/core'
import { operations } from './.generated/index.js'
import { serializeArguments, slackRequest } from './call.js'
import { applyOverrides, isAdminAction } from './overrides.js'
import { uploadFile } from './upload.js'

/**
 * Turns a generated Slack operation into an action. It builds the request as `restAction`
 * does, and adds two things that Slack needs:
 * - a list or an object in the input goes as JSON text in the form body;
 * - an answer `{ ok: false, error }` (HTTP 200) becomes a `BiscuitError`.
 */
export function slackAction(operation: RestOperation): Action & RestOperation {
  const base = restAction(operation)
  return {
    ...base,
    async run(context: ActionContext, input: unknown): Promise<unknown> {
      const request = restRequest(operation, serializeArguments(input))
      return slackRequest<unknown>(context, operation.name, request)
    },
  }
}

function isRest(operation: OperationManifest): operation is RestOperation {
  return operation.kind === 'rest'
}

const all: readonly Action[] = [
  ...operations.filter(isRest).map(operation => slackAction(applyOverrides(operation))),
  uploadFile,
]

/** Each action but the admin API. */
export const standardActions: readonly Action[] = all.filter(action => !isAdminAction(action.name))
/** The actions of the admin API (`admin.*`). */
export const adminActions: readonly Action[] = all.filter(action => isAdminAction(action.name))
