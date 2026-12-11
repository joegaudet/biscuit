import type { ObjectSchema } from '../schema.js'
import type { BiscuitTool, ToolCallOptions } from '../tools.js'
import { dispatcher } from './shared.js'

// Structural types of the Anthropic Messages API. They match `Tool`, `ToolUseBlock` and
// `ToolResultBlockParam` of `@anthropic-ai/sdk` (tests/adapters.types.test.ts checks it).

export interface AnthropicTool {
  name: string
  description: string
  input_schema: { type: 'object'; [key: string]: unknown }
}

/** The fields of a `tool_use` content block that the handler reads. */
export interface AnthropicToolUse {
  readonly type: 'tool_use'
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export interface AnthropicToolResult {
  type: 'tool_result'
  tool_use_id: string
  content: string
  is_error?: boolean
}

export interface AnthropicTools {
  /** The value for `tools` of `client.messages.create`. */
  readonly tools: AnthropicTool[]
  /** Runs one `tool_use` block. Returns the `tool_result` block for the next user message. */
  handle(block: AnthropicToolUse, callOptions?: ToolCallOptions): Promise<AnthropicToolResult>
}

export function toAnthropic(tools: readonly BiscuitTool[]): AnthropicTools {
  const dispatch = dispatcher(tools)
  return {
    tools: tools.map(tool => ({
      name: tool.name,
      description: tool.description,
      input_schema: { ...(tool.inputSchema as ObjectSchema) },
    })),
    async handle(block, callOptions) {
      const result = await dispatch(block.name, block.input, callOptions)
      return {
        type: 'tool_result',
        tool_use_id: block.id,
        content: result.text,
        ...(result.isError ? { is_error: true } : {}),
      }
    },
  }
}
