// A typed `run`: codegen writes the input and the output type of each action.
import type { Biscuit, Caller } from '@biscuit-ts/core'
import type { ActionMap } from '@biscuit-ts/github'
import { typed } from '@biscuit-ts/tools'

export async function openIssue(biscuit: Biscuit, caller: Caller) {
  const github = typed<ActionMap>()(biscuit) // the same object, with types
  const result = await github.run(
    'github.issues.create',
    { owner: 'acme', repo: 'app', title: 'The webhook does not retry' },
    caller,
  )
  return result.status === 'done' ? result.output.html_url : result.approval.id
}
