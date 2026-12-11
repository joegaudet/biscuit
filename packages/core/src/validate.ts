import { Validator } from '@cfworker/json-schema'
import { BiscuitError } from './errors.js'
import type { ActionMeta, JsonSchema } from './types.js'

export interface InputIssue {
  /** A JSON pointer in the input, for example `/labels/0`. Empty for the input itself. */
  readonly path: string
  readonly message: string
}

// One validator for each schema object, made on first use: a connector can have 1,300 actions.
const WRAPPERS = new Set([
  'properties',
  'patternProperties',
  'additionalProperties',
  'items',
  'prefixItems',
  'allOf',
  '$ref',
])
const validators = new WeakMap<JsonSchema, Validator>()

function validatorOf(action: ActionMeta): Validator {
  let validator = validators.get(action.input)
  if (!validator) {
    try {
      validator = new Validator(
        action.input as ConstructorParameters<typeof Validator>[0],
        '2020-12',
        false,
      )
    } catch {
      throw new BiscuitError('CONFIG', `${action.name}: the input schema is invalid.`)
    }
    validators.set(action.input, validator)
  }
  return validator
}

/** Checks an input against the input schema of an action. Returns the issues, deepest first. */
export function inputIssues(action: ActionMeta, input: unknown): InputIssue[] {
  let result
  try {
    result = validatorOf(action).validate(input)
  } catch (error) {
    if (error instanceof BiscuitError) throw error
    throw new BiscuitError('CONFIG', `${action.name}: the input schema cannot be used.`)
  }
  if (result.valid) return []
  const seen = new Set<string>()
  const issues: InputIssue[] = []
  for (const unit of result.errors) {
    // These keywords only repeat the error of a child.
    if (WRAPPERS.has(unit.keyword)) continue
    const path = unit.instanceLocation.replace(/^#/, '')
    const key = `${path}\n${unit.keyword}`
    if (seen.has(key)) continue
    seen.add(key)
    issues.push({
      path,
      message: unit.keyword === 'false' ? 'This value is not allowed here.' : unit.error,
    })
  }
  if (issues.length === 0) {
    const first = result.errors[0]
    issues.push({
      path: first?.instanceLocation.replace(/^#/, '') ?? '',
      message: first?.error ?? 'The input is invalid.',
    })
  }
  return issues
}

/** Throws `BiscuitError('INVALID_INPUT')` with the paths when the input does not match. */
export function validateInput(action: ActionMeta, input: unknown): void {
  const issues = inputIssues(action, input)
  if (issues.length === 0) return
  const paths = [...new Set(issues.map(issue => issue.path || '(input)'))].slice(0, 5).join(', ')
  throw new BiscuitError('INVALID_INPUT', `${action.name}: invalid input at ${paths}.`, {
    details: { errors: issues.slice(0, 50) },
  })
}
