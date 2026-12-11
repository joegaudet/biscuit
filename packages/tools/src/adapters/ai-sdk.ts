import type { ToolResult } from '../result.js'
import type { ObjectSchema } from '../schema.js'
import type { BiscuitTool } from '../tools.js'

// The Vercel AI SDK (`ai` 5 and later) takes a tool as
// `tool({ description, inputSchema: jsonSchema(schema), execute })`. A schema of the SDK
// holds a private symbol, so only `jsonSchema` of the SDK can make one. The host app passes
// `tool` and `jsonSchema` in: this package does not depend on `ai`.

/** The definition that `toAiSdk` gives to `tool` of the AI SDK. */
export interface AiSdkToolDefinition<SCHEMA> {
  title: string
  description: string
  inputSchema: SCHEMA
  execute(input: unknown, options: { abortSignal?: AbortSignal }): Promise<ToolResult>
  /** Sends the JSON text of the result to the model, as an error when it is one. */
  toModelOutput(options: { output: ToolResult }): {
    type: 'text' | 'error-text'
    value: string
  }
}

export interface AiSdk<TOOL> {
  /** `jsonSchema` of the `ai` package. */
  jsonSchema(schema: ObjectSchema): unknown
  /**
   * `tool` of the `ai` package. It has overloads with type parameters, so the definition is
   * typed as `never` here: each overload accepts it. `AiSdkToolDefinition` is what it gets.
   */
  tool(definition: never): TOOL
}

/**
 * Returns a record of AI SDK tools, by tool name, for `generateText({ tools })`.
 *
 * ```ts
 * import { jsonSchema, tool } from 'ai'
 * const tools = toAiSdk(createTools(biscuit, { caller }), { jsonSchema, tool })
 * ```
 */
export function toAiSdk<TOOL>(
  tools: readonly BiscuitTool[],
  sdk: AiSdk<TOOL>,
): Record<string, TOOL> {
  const out: Record<string, TOOL> = {}
  for (const tool of tools) {
    const definition: AiSdkToolDefinition<unknown> = {
      title: tool.title,
      description: tool.description,
      inputSchema: sdk.jsonSchema(tool.inputSchema),
      execute: (input, options) =>
        tool.execute(input, options?.abortSignal ? { signal: options.abortSignal } : undefined),
      toModelOutput: ({ output }) => ({
        type: output.isError ? 'error-text' : 'text',
        value: output.text,
      }),
    }
    out[tool.name] = sdk.tool(definition as never)
  }
  return out
}
