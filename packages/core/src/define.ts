import { isArray, isFunction, isPlainObject, isString } from '@sindresorhus/is'
import { BiscuitError } from './errors.js'
import type { Action, Connector } from './types.js'

const RISKS = new Set(['read', 'write', 'destructive', 'public'])
const KINDS = new Set(['user', 'install'])
const CONNECTOR_ID = /^[a-z][a-z0-9_-]*$/
const ACTION_NAME = /^[a-z][a-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/

function fail(message: string): never {
  throw new BiscuitError('CONFIG', message)
}

function checkAction(action: Action): void {
  if (!isPlainObject(action)) fail('An action must be an object.')
  const { name } = action
  if (!isString(name) || !ACTION_NAME.test(name)) {
    fail(`Invalid action name ${JSON.stringify(name)}. Use <connector>.<group>.<verb>.`)
  }
  if (!isString(action.connector) || !CONNECTOR_ID.test(action.connector)) {
    fail(`Action ${name}: invalid connector id ${JSON.stringify(action.connector)}.`)
  }
  if (!name.startsWith(`${action.connector}.`)) {
    fail(`Action ${name}: the name must start with "${action.connector}.".`)
  }
  if (!RISKS.has(action.risk)) {
    fail(`Action ${name}: risk must be read, write, destructive or public.`)
  }
  if (!isString(action.title) || action.title === '') fail(`Action ${name}: title is missing.`)
  if (!isString(action.description)) fail(`Action ${name}: description is missing.`)
  if (!isPlainObject(action.input)) fail(`Action ${name}: input must be a JSON Schema object.`)
  if (!isFunction(action.run)) fail(`Action ${name}: run must be a function.`)
  if (action.identities !== undefined) {
    if (!isArray(action.identities) || action.identities.some(kind => !KINDS.has(kind))) {
      fail(`Action ${name}: identities must hold "user" or "install".`)
    }
  }
}

/** Checks an action and freezes it. Throws `BiscuitError('CONFIG')` for a bad one. */
export function defineAction<I = unknown, O = unknown>(action: Action<I, O>): Action<I, O> {
  checkAction(action as Action)
  return Object.isFrozen(action) ? action : Object.freeze({ ...action })
}

function unique(names: readonly string[], what: string, connector: string): void {
  const seen = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) fail(`Connector ${connector}: duplicate ${what} "${name}".`)
    seen.add(name)
  }
}

/** Checks a connector and its actions and freezes them. Throws `BiscuitError('CONFIG')`. */
export function defineConnector(connector: Connector): Connector {
  if (!isPlainObject(connector)) fail('A connector must be an object.')
  const { id } = connector
  if (!isString(id) || !CONNECTOR_ID.test(id)) {
    fail(`Invalid connector id ${JSON.stringify(id)}. Use lower case letters, digits, "-" or "_".`)
  }
  if (!isString(connector.name) || connector.name === '') fail(`Connector ${id}: name is missing.`)
  if (!isString(connector.baseUrl) && !isFunction(connector.baseUrl)) {
    fail(`Connector ${id}: baseUrl must be a string or a function.`)
  }
  if (!isArray(connector.auth)) fail(`Connector ${id}: auth must be an array.`)
  for (const spec of connector.auth) {
    if (!['oauth2', 'token', 'custom'].includes(spec.type) || !KINDS.has(spec.kind)) {
      fail(`Connector ${id}: an auth spec has an invalid type or kind.`)
    }
  }
  if (!isArray(connector.actions)) fail(`Connector ${id}: actions must be an array.`)
  if (!isArray(connector.types)) fail(`Connector ${id}: types must be an array.`)

  const actions = connector.actions.map(action => {
    const defined = defineAction(action)
    if (defined.connector !== id) {
      fail(`Action ${defined.name} belongs to connector "${defined.connector}", not "${id}".`)
    }
    return defined
  })
  unique(
    actions.map(action => action.name),
    'action',
    id,
  )
  unique(
    connector.types.map(type => type.name),
    'type',
    id,
  )
  unique(
    (connector.sync ?? []).map(resource => resource.name),
    'sync resource',
    id,
  )
  for (const reference of connector.references ?? []) {
    if (!(reference.pattern instanceof RegExp) || !reference.pattern.global) {
      fail(`Connector ${id}: each reference pattern needs the "g" flag.`)
    }
  }
  return Object.freeze({ ...connector, actions: Object.freeze(actions) })
}
