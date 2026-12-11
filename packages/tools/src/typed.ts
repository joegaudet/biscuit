import type { Biscuit, Caller, RunOptions, RunResult } from '@biscuit-ts/core'

/**
 * The shape of the `ActionMap` interface that `@biscuit-ts/codegen` writes:
 * an action name maps to its input type and its output type.
 */
export type ActionMapLike = { readonly [name: string]: { input: unknown; output: unknown } }

export type ActionName<M> = keyof M & string
export type ActionInput<M, K extends keyof M> = M[K] extends { input: infer I } ? I : never
export type ActionOutput<M, K extends keyof M> = M[K] extends { output: infer O } ? O : never

/** `biscuit.run` with the input and the output of each action in `M`. */
export interface TypedRun<M> {
  <K extends ActionName<M>>(
    name: K,
    input: ActionInput<M, K>,
    caller: Caller,
    options?: RunOptions,
  ): Promise<RunResult<ActionOutput<M, K>>>
}

/** A `Biscuit` whose `run` knows the types of the actions in `M`. */
export type TypedBiscuit<M, B extends Pick<Biscuit, 'run'> = Biscuit> = Omit<B, 'run'> & {
  readonly run: TypedRun<M>
}

/**
 * Gives `biscuit.run` the types of an `ActionMap`. It changes only the type: it returns the
 * same object.
 *
 * ```ts
 * import type { ActionMap } from '@biscuit-ts/github'
 * const github = typed<ActionMap>()(biscuit)
 * const result = await github.run('github.issues.create', { owner, repo, title }, caller)
 * ```
 */
export function typed<M>(): <B extends Pick<Biscuit, 'run'>>(biscuit: B) => TypedBiscuit<M, B> {
  return biscuit => biscuit as never
}
