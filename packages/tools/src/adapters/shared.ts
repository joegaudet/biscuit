import is from '@sindresorhus/is'
import { errorFields, type ToolResult } from '../result.js'
import type { BiscuitTool, ToolCallOptions } from '../tools.js'

export type Dispatch = (
  name: string,
  input: unknown,
  callOptions?: ToolCallOptions,
) => Promise<ToolResult>

/** Finds the tool of a call by its name and runs it. An unknown name gives an error result. */
export function dispatcher(tools: readonly BiscuitTool[]): Dispatch {
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  return async (name, input, callOptions) => {
    const tool = byName.get(name)
    if (tool === undefined) return errorFields('NOT_FOUND', `No tool has the name "${name}".`)
    return tool.execute(input, callOptions)
  }
}

/** Reads the JSON text of the arguments of a function call. */
export function parseArguments(text: unknown): { input: unknown } | { error: ToolResult } {
  if (!is.string(text) || text.trim() === '') return { input: {} }
  try {
    return { input: JSON.parse(text) as unknown }
  } catch {
    return { error: errorFields('INVALID_INPUT', 'The arguments are not valid JSON.') }
  }
}
