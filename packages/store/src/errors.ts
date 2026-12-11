export type StoreErrorCode =
  /** A method got an empty tenant. */
  | 'TENANT_REQUIRED'
  /** The connection, the record or the approval is not there (in this tenant). */
  | 'NOT_FOUND'
  /** The row exists already. */
  | 'CONFLICT'
  /** The approval is not in a state that allows the change (a second approve, for example). */
  | 'APPROVAL_STATE'
  /** The encryption key is missing, too short or weak. */
  | 'ENCRYPTION_KEY'
  /** Sealed credentials did not open: a wrong key, or changed bytes. */
  | 'CREDENTIALS_SEALED'
  /** A bad argument: a cursor, a schema name, a path. */
  | 'INVALID'

/** Each error of the store. The message never holds a secret. */
export class StoreError extends Error {
  readonly code: StoreErrorCode

  constructor(code: StoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'StoreError'
    this.code = code
  }
}
