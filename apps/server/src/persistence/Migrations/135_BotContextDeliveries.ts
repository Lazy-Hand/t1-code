import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Persist bot context deliveries across restarts so resumed threads keep dedup state.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_context_deliveries (
      cache_key TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      provider_thread_id TEXT NOT NULL,
      native_thread_id TEXT,
      compaction_count INTEGER NOT NULL,
      kind TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX bot_context_deliveries_project_idx
    ON bot_context_deliveries(project_id)
  `;
  yield* sql`
    CREATE INDEX bot_context_deliveries_thread_session_idx
    ON bot_context_deliveries(thread_id, provider_thread_id)
  `;
  yield* sql`
    CREATE INDEX bot_context_deliveries_updated_at_idx
    ON bot_context_deliveries(updated_at)
  `;
});
