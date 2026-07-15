import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Feedback-hosting persistence. The production AWS release uses the normalized
// PostgreSQL model in database/schema.sql instead of this portable snapshot.
export const feedbackAppState = sqliteTable("feedback_app_state", {
  id: text("id").primaryKey(),
  payload: text("payload").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
