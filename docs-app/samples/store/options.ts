// Two options of the store: row level security, and semantic search.
import { pgDb, postgresStore } from '@biscuit-ts/store'
import type pg from 'pg'

/** Your embedding model: texts in, one vector for each text out. */
declare function embedTexts(texts: readonly string[]): Promise<number[][]>

export async function withOptions(pool: pg.Pool) {
  const store = postgresStore({
    db: pgDb(pool),
    encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,

    // A second barrier in the database. Connect with a role that is not a superuser.
    rowLevelSecurity: true,

    // Vector search next to full-text search. It needs the pgvector extension.
    embed: texts => embedTexts(texts),
    embeddingDimensions: 1536, // optional: makes an HNSW index
    semantic: { weight: 0.5, minSimilarity: 0.3 },
    onEmbedError: error => console.error('embed failed', String(error)),
  })

  await store.migrate() // as the owner of the tables
  const on = await store.semanticSearch() // true when the vector search is on
  if (on) await store.embedPending('org-1', 500) // records with no current vector
  return store
}
