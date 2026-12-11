// The Linear connector that also links a bare issue key, such as ENG-42.
import { createLinear } from '@biscuit-ts/linear'

// A bare key looks like `UTF-8`. So name the team keys of your workspace.
export const linear = createLinear({ teamKeys: ['ENG', 'OPS'] })
