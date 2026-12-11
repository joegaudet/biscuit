const RUNNER_REASON =
  'Returns a token for a self-hosted runner. A tool result must not hold a secret, so the ' +
  'action is not in the default set. Add it with the `optIn` option of `createGithub`.'

const JIT_REASON =
  'Returns the configuration of a just-in-time runner, which holds its credentials. A tool ' +
  'result must not hold a secret, so the action is not in the default set. Add it with the ' +
  '`optIn` option of `createGithub`.'

const MANIFEST_REASON =
  'Returns the client secret, the private key and the webhook secret of a new GitHub App. A ' +
  'tool result must not hold a secret, so the action is not in the default set. Add it with ' +
  'the `optIn` option of `createGithub`.'

/**
 * The actions that return a secret, by action name, with the reason. Codegen writes each one,
 * but `github`, `createGithub()` and the group modules leave them out. A host app adds one by
 * name: `createGithub({ optIn: ['github.actions.createRegistrationTokenForRepo'] })`.
 */
export const optIn: Readonly<Record<string, string>> = {
  'github.actions.createRegistrationTokenForOrg': RUNNER_REASON,
  'github.actions.createRegistrationTokenForRepo': RUNNER_REASON,
  'github.actions.createRemoveTokenForOrg': RUNNER_REASON,
  'github.actions.createRemoveTokenForRepo': RUNNER_REASON,
  'github.actions.generateRunnerJitconfigForOrg': JIT_REASON,
  'github.actions.generateRunnerJitconfigForRepo': JIT_REASON,
  'github.apps.createFromManifest': MANIFEST_REASON,
}

/** `false` for an opt-in action. The group modules filter their operations with it. */
export function inDefaultSet(operation: { readonly name: string }): boolean {
  return !Object.hasOwn(optIn, operation.name)
}
