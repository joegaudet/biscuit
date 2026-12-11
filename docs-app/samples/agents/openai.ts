// The OpenAI SDK: the Responses API and the Chat Completions API.
import OpenAI from 'openai'
import type { Biscuit, Caller } from '@biscuit-ts/core'
import { createTools, toOpenAI } from '@biscuit-ts/tools'

const client = new OpenAI()

export async function responsesTurn(
  biscuit: Biscuit,
  caller: Caller,
  model: string,
  input: OpenAI.Responses.ResponseInput,
) {
  const { tools, handle } = toOpenAI(createTools(biscuit, { caller }))
  const response = await client.responses.create({ model, input, tools })
  for (const item of response.output) {
    if (item.type === 'function_call') input.push(item, await handle(item))
  }
  return response
}

export async function chatTurn(
  biscuit: Biscuit,
  caller: Caller,
  model: string,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
) {
  const { chatTools, handle } = toOpenAI(createTools(biscuit, { caller }))
  const completion = await client.chat.completions.create({ model, messages, tools: chatTools })
  for (const call of completion.choices[0]?.message.tool_calls ?? []) {
    if (call.type === 'function') messages.push(await handle(call))
  }
  return completion
}
