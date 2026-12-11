// A type check only, with no runtime code: the tool components of this package fit the
// `@toolComponents` argument of the real `<Chat>` of `@ember-marquetry/chat`. The public
// types do not import the chat package, because it is an optional peer.
import type { ChatSignature, ToolComponentSignature } from '@ember-marquetry/chat'
import type { BiscuitToolSignature } from '../components/tools.gts'
import type { biscuitToolComponents, biscuitToolComponentsFor } from '../tool-components.ts'

type Accepted = NonNullable<ChatSignature['Args']['toolComponents']>
type Assert<T extends true> = T
type Fits<A, B> = A extends B ? true : false

export type ChatContract = [
  Assert<Fits<typeof biscuitToolComponents, Accepted>>,
  Assert<Fits<ReturnType<typeof biscuitToolComponentsFor>, Accepted>>,
  Assert<Fits<ToolComponentSignature['Args'], BiscuitToolSignature['Args']>>,
  Assert<Fits<BiscuitToolSignature['Args'], ToolComponentSignature['Args']>>,
]
