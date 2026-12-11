// Runtime tests of the adapters. The type checks against the real SDK typings are at the
// end: `pnpm typecheck:tools` (tsconfig.tools.json) compiles this file.
import type Anthropic from '@anthropic-ai/sdk'
import { generateText, jsonSchema, tool, type Tool, type ToolSet } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type OpenAI from 'openai'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { createTools, toAiSdk, toAnthropic, toOpenAI, type ToolResult } from '../src/index.js'
import { ALICE, world } from './setup.js'

const PICK = ['acme.issues.get', 'acme.messages.post', 'acme.issues.delete']

describe('toAnthropic', () => {
  it('maps the tools and handles a tool_use block', async () => {
    const { biscuit } = await world()
    const tools = createTools(biscuit, { caller: ALICE, actions: PICK })
    const anthropic = toAnthropic(tools)
    expect(anthropic.tools).toHaveLength(tools.length)
    expect(anthropic.tools[0]).toEqual({
      name: 'acme_issues_get',
      description: 'Reads one issue.',
      input_schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    })

    // The request type of the SDK accepts the tools.
    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: 'claude-opus-5-5',
      max_tokens: 1024,
      tools: anthropic.tools,
      messages: [{ role: 'user', content: 'Read issue 1.' }],
    }
    expectTypeOf(anthropic.tools).toExtend<Anthropic.Tool[]>()
    expect(params.tools).toBe(anthropic.tools)

    // A block as the API returns it (`Anthropic.ToolUseBlock`).
    const block: Anthropic.ToolUseBlock = {
      type: 'tool_use',
      id: 'toolu_01',
      name: 'acme_issues_get',
      input: { id: '1' },
      caller: { type: 'direct' },
    }
    const result: Anthropic.ToolResultBlockParam = await anthropic.handle(block)
    expect(result.type).toBe('tool_result')
    expect(result.tool_use_id).toBe('toolu_01')
    expect(result.is_error).toBeUndefined()
    expect(JSON.parse(result.content as string)).toMatchObject({
      status: 'done',
      data: { id: '1' },
    })
    // The block goes back in a user message.
    const next: Anthropic.MessageParam = { role: 'user', content: [result] }
    expect(next.content).toHaveLength(1)

    const pending = await anthropic.handle({
      ...block,
      name: 'acme_messages_post',
      input: { channel: 'C', text: 'hi' },
    })
    expect(pending.is_error).toBeUndefined()
    expect(JSON.parse(pending.content)).toMatchObject({ status: 'pending_approval' })

    const refused = await anthropic.handle({ ...block, name: 'acme_issues_delete' })
    expect(refused.is_error).toBe(true)
    expect(JSON.parse(refused.content)).toMatchObject({ status: 'error', code: 'REFUSED' })

    const unknown = await anthropic.handle({ ...block, name: 'approve_everything' })
    expect(unknown.is_error).toBe(true)
    expect(JSON.parse(unknown.content)).toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('toOpenAI', () => {
  it('maps the tools for the Responses API and handles a function_call', async () => {
    const { biscuit } = await world()
    const openai = toOpenAI(createTools(biscuit, { caller: ALICE, actions: PICK }))
    expect(openai.tools[0]).toEqual({
      type: 'function',
      name: 'acme_issues_get',
      description: 'Reads one issue.',
      parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      strict: false,
    })
    expectTypeOf(openai.tools).toExtend<OpenAI.Responses.FunctionTool[]>()
    const params: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      model: 'gpt-test',
      input: 'Read issue 1.',
      tools: openai.tools,
    }
    expect(params.tools).toBe(openai.tools)

    const call: OpenAI.Responses.ResponseFunctionToolCall = {
      type: 'function_call',
      call_id: 'call_1',
      name: 'acme_issues_get',
      arguments: '{"id":"1"}',
    }
    const output = await openai.handle(call)
    const item: OpenAI.Responses.ResponseInputItem = output
    expect(item).toMatchObject({ type: 'function_call_output', call_id: 'call_1' })
    expect(JSON.parse(output.output)).toMatchObject({ status: 'done', data: { id: '1' } })

    const bad = await openai.handle({ ...call, arguments: '{not json' })
    expect(JSON.parse(bad.output)).toMatchObject({ status: 'error', code: 'INVALID_INPUT' })
    const empty = await openai.handle({ ...call, name: 'biscuit_list_connections', arguments: '' })
    expect(JSON.parse(empty.output)).toMatchObject({ status: 'done' })
  })

  it('maps the tools for Chat Completions and handles a tool call', async () => {
    const { biscuit } = await world()
    const openai = toOpenAI(createTools(biscuit, { caller: ALICE, actions: PICK }))
    expect(openai.chatTools[0]).toEqual({
      type: 'function',
      function: {
        name: 'acme_issues_get',
        description: 'Reads one issue.',
        parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
    })
    expectTypeOf(openai.chatTools).toExtend<OpenAI.Chat.Completions.ChatCompletionTool[]>()
    const call: OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall = {
      type: 'function',
      id: 'call_2',
      function: { name: 'acme_issues_delete', arguments: '{"id":"1"}' },
    }
    const message: OpenAI.Chat.Completions.ChatCompletionToolMessageParam =
      await openai.handle(call)
    expect(message.role).toBe('tool')
    expect(message.tool_call_id).toBe('call_2')
    expect(JSON.parse(message.content as string)).toMatchObject({ code: 'REFUSED' })
  })
})

describe('toAiSdk', () => {
  it('makes a ToolSet with the functions of the ai package', async () => {
    const { biscuit } = await world()
    const tools = createTools(biscuit, { caller: ALICE, actions: PICK })
    const set = toAiSdk(tools, { jsonSchema, tool })
    const asToolSet: ToolSet = set
    expect(Object.keys(asToolSet)).toEqual(tools.map(candidate => candidate.name))

    // `tool` of the SDK returns `Tool<never, never>` for a definition typed as `never`.
    type Loose = Tool<unknown, ToolResult>
    const get = set['acme_issues_get'] as unknown as Loose
    expect(get.description).toBe('Reads one issue.')
    expect(get.title).toBe('Get an issue')
    expect(await (get.inputSchema as { jsonSchema: unknown }).jsonSchema).toEqual({
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' } },
    })
    const options = { toolCallId: 't1', messages: [], context: {} }
    const output = (await get.execute!({ id: '1' }, options)) as ToolResult
    expect(output).toMatchObject({ status: 'done', isError: false })
    expect(get.toModelOutput!({ toolCallId: 't1', input: {}, output })).toEqual({
      type: 'text',
      value: output.text,
    })
    const remove = set['acme_issues_delete'] as unknown as Loose
    const refused = (await remove.execute!({ id: '1' }, options)) as ToolResult
    expect(remove.toModelOutput!({ toolCallId: 't2', input: {}, output: refused })).toMatchObject({
      type: 'error-text',
    })
  })

  it('runs in generateText of the ai package, with a mock model', async () => {
    const { biscuit } = await world()
    const set = toAiSdk(createTools(biscuit, { caller: ALICE, actions: PICK }), {
      jsonSchema,
      tool,
    })
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    }
    let step = 0
    const model = new MockLanguageModelV3({
      doGenerate: async () => {
        step += 1
        return step === 1
          ? {
              content: [
                {
                  type: 'tool-call' as const,
                  toolCallId: 'c1',
                  toolName: 'acme_issues_get',
                  input: '{"id":"1"}',
                },
              ],
              finishReason: { unified: 'tool-calls' as const, raw: undefined },
              usage,
              warnings: [],
            }
          : {
              content: [{ type: 'text' as const, text: 'done' }],
              finishReason: { unified: 'stop' as const, raw: undefined },
              usage,
              warnings: [],
            }
      },
    })
    const result = await generateText({ model, tools: set, prompt: 'Read issue 1.' })
    const toolResult = result.steps[0]!.toolResults[0]!
    expect(toolResult.toolName).toBe('acme_issues_get')
    expect(toolResult.output).toMatchObject({ status: 'done', structured: { data: { id: '1' } } })
  })
})
