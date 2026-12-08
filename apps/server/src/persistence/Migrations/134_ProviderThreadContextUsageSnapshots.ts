import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Latest provider-reported context category breakdown so stopped or restarted sessions keep it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE provider_thread_context_usage_snapshots (
      provider_thread_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
