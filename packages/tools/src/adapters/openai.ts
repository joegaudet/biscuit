import type { BiscuitTool, ToolCallOptions } from '../tools.js'
import { dispatcher, parseArguments } from './shared.js'

// Structural types of the OpenAI Responses API and Chat Completions API. They match the
// types of the `openai` package (tests/adapters.types.test.ts checks it).

/** A function tool of the Responses API. */
export interface OpenAIResponsesTool {
  type: 'function'
  name: string
  description: string
  parameters: { [key: string]: unknown }
  strict: boolean
}

/** A function tool of the Chat Completions API. */
export interface OpenAIChatTool {
  type: 'function'
  function: { name: string; description: string; parameters: { [key: string]: unknown } }
}

/** A `function_call` output item of the Responses API. */
export interface OpenAIFunctionCall {
  readonly type: 'function_call'
  readonly call_id: string
  readonly name: string
  readonly arguments: string
}

/** A tool call of a Chat Completions assistant message. */
export interface OpenAIChatToolCall {
  readonly type: 'function'
  readonly id: string
  readonly function: { readonly name: string; readonly arguments: string }
}

export interface OpenAIFunctionCallOutput {
  type: 'function_call_output'
  call_id: string
  output: string
}

export interface OpenAIToolMessage {
  role: 'tool'
  tool_call_id: string
  content: string
}

export interface OpenAITools {
  /** The value for `tools` of `client.responses.create`. */
  readonly tools: OpenAIResponsesTool[]
  /** The value for `tools` of `client.chat.completions.create`. */
  readonly chatTools: OpenAIChatTool[]
  /** Runs a `function_call` item. Returns the `function_call_output` input item. */
  handle(call: OpenAIFunctionCall, callOptions?: ToolCallOptions): Promise<OpenAIFunctionCallOutput>
  /** Runs a Chat Completions tool call. Returns the `tool` message. */
  handle(call: OpenAIChatToolCall, callOptions?: ToolCallOptions): Promise<OpenAIToolMessage>
}

export function toOpenAI(tools: readonly BiscuitTool[]): OpenAITools {
  const dispatch = dispatcher(tools)
  async function run(name: string, args: string, callOptions?: ToolCallOptions): Promise<string> {
    const parsed = parseArguments(args)
    if ('error' in parsed) return parsed.error.text
    // The APIs of OpenAI have no error flag. The text holds `"status":"error"`.
    return (await dispatch(name, parsed.input, callOptions)).text
  }
  async function handle(
    call: OpenAIFunctionCall | OpenAIChatToolCall,
    callOptions?: ToolCallOptions,
  ): Promise<OpenAIFunctionCallOutput | OpenAIToolMessage> {
    if (call.type === 'function_call') {
      return {
        type: 'function_call_output',
        call_id: call.call_id,
        output: await run(call.name, call.arguments, callOptions),
      }
    }
    return {
      role: 'tool',
      tool_call_id: call.id,
      content: await run(call.function.name, call.function.arguments, callOptions),
    }
  }
  return {
    // `strict: false`: the schema of an action does not follow the strict subset.
    tools: tools.map(tool => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: { ...tool.inputSchema },
      strict: false,
    })),
    chatTools: tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: { ...tool.inputSchema },
      },
    })),
    handle: handle as OpenAITools['handle'],
  }
}
