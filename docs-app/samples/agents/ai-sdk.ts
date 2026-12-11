// The Vercel AI SDK, version 5 or later.
import { generateText, jsonSchema, tool, type LanguageModel } from 'ai'
import type { Biscuit, Caller } from '@biscuit-ts/core'
import { createTools, toAiSdk } from '@biscuit-ts/tools'

export async function answer(
  biscuit: Biscuit,
  caller: Caller,
  model: LanguageModel,
  prompt: string,
) {
  // Pass `jsonSchema` and `tool` of your own `ai` package.
  const tools = toAiSdk(createTools(biscuit, { caller }), { jsonSchema, tool })
  const result = await generateText({ model, tools, prompt })
  return result.text
}
