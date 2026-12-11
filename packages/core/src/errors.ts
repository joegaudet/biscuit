export type BiscuitErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'REFUSED'
  | 'NO_POLICY'
  | 'NO_CONNECTION'
  | 'NEEDS_REAUTH'
  | 'RATE_LIMITED'
  | 'WEBHOOK_SIGNATURE'
  | 'UPSTREAM'
  | 'CONFIG'

export interface BiscuitErrorOptions {
  /** The HTTP status of the service, when the error came from a response. */
  readonly status?: number
  /** Facts for the caller. Never a secret. */
  readonly details?: unknown
  readonly cause?: unknown
}

/** The one error type of Biscuit. The message never holds a secret. */
export class BiscuitError extends Error {
  readonly code: BiscuitErrorCode
  readonly status?: number
  readonly details?: unknown

  constructor(code: BiscuitErrorCode, message: string, options: BiscuitErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'BiscuitError'
    this.code = code
    if (options.status !== undefined) this.status = options.status
    if (options.details !== undefined) this.details = options.details
  }
}

export function isBiscuitError(error: unknown, code?: BiscuitErrorCode): error is BiscuitError {
  return error instanceof BiscuitError && (code === undefined || error.code === code)
}
