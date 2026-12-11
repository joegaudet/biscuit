// Hand the tools to an agent: here, the Anthropic Messages API.
import Anthropic from '@anthropic-ai/sdk'
import type { Caller } from '@biscuit-ts/core'
import { createTools, toAnthropic } from '@biscuit-ts/tools'
import { biscuit } from './shared.ts'

const client = new Anthropic()

export async function turn(
  caller: Caller,
  model: string,
  messages: Anthropic.MessageParam[],
): Promise<Anthropic.Message> {
  // The caller comes from your app. No tool input can change the tenant or the user.
  const { tools, handle } = toAnthropic(createTools(biscuit, { caller }))
  const message = await client.messages.create({ model, max_tokens: 4096, tools, messages })

  const results: Anthropic.ToolResultBlockParam[] = []
  for (const block of message.content) {
    if (block.type === 'tool_use') results.push(await handle(block))
  }
  messages.push({ role: 'assistant', content: message.content })
  if (results.length > 0) messages.push({ role: 'user', content: results })
  return message
}
