import { and, eq, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { EVAL_USER_TTL_HOURS } from "./config";

/**
 * Deletes users made by /api/eval/token once they are 24 hours old. Their
 * carts, previews and orders go with them (ON DELETE CASCADE). Runs whenever a
 * new eval token is created, since the free plan has no scheduled jobs.
 */
export async function deleteExpiredEvalUsers(): Promise<number> {
  const deleted = await db
    .delete(schema.users)
    .where(and(eq(schema.users.isEval, true), lt(schema.users.createdAt, sql`now() - make_interval(hours => ${EVAL_USER_TTL_HOURS})`)))
    .returning({ id: schema.users.id });
  return deleted.length;
}
