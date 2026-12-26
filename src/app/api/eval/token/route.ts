import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db, schema } from "@/db";
import { signToken } from "@/lib/auth/token";
import { profileColumns } from "@/lib/auth/users";
import { evalProfileSchema, firstError } from "@/lib/auth/validation";
import { deleteExpiredEvalUsers } from "@/lib/commerce/cleanup";
import { jsonError, readJson } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/rate-limit";

const LIMIT_PER_MINUTE = 30;

/**
 * Required contract: POST {diet, allergens, city, budget} -> {token}.
 * Creates a fresh user with that profile; the token is the MCP bearer token.
 */
export async function POST(req: Request) {
  const limit = await rateLimit(`eval-token:${clientIp(req)}`, LIMIT_PER_MINUTE, 60);
  if (!limit.allowed) {
    return jsonError(429, "Too many test tokens requested, try again shortly", {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }

  const parsed = evalProfileSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, firstError(parsed.error));
  const p = parsed.data;

  // Housekeeping must never block token creation.
  await deleteExpiredEvalUsers().catch((e) => console.error("eval user cleanup failed", e));

  const [user] = await db
    .insert(schema.users)
    .values({
      email: `eval-${randomUUID()}@twiggy.test`,
      isEval: true,
      ...profileColumns({ ...p, name: "Eval user", address: `City centre, ${p.city}` }),
    })
    .returning({ id: schema.users.id });

  return NextResponse.json({ token: await signToken(user.id) }, { headers: { "Cache-Control": "no-store" } });
}
