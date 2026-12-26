import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { verifyToken } from "@/lib/auth/token";
import { registerTools, SERVER_INSTRUCTIONS } from "@/lib/mcp/server";
import type { User } from "@/db/schema";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

const CALLS_PER_MINUTE = 120;

const mcp = createMcpHandler(registerTools, {
  serverInfo: { name: "twiggy", version: "1.0.0" },
  instructions: SERVER_INSTRUCTIONS,
  maxSubscriptions: 0,
});

/** Bearer token -> user. Returning undefined makes withMcpAuth answer 401. */
async function verify(_req: Request, bearer?: string) {
  if (!bearer) return undefined;
  const userId = await verifyToken(bearer);
  if (!userId) return undefined;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) return undefined;
  return { token: bearer, clientId: user.id, scopes: [], extra: { user } };
}

/** Per-user limit protects the free-tier quotas from runaway clients. */
async function limited(req: Request): Promise<Response> {
  const user = req.auth?.extra?.user as User;
  const limit = await rateLimit(`mcp:${user.id}`, CALLS_PER_MINUTE, 60);
  if (!limit.allowed) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32000, message: `Rate limit: at most ${CALLS_PER_MINUTE} calls per minute. Retry in ${limit.retryAfterSeconds}s.` } },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  return mcp(req);
}

const handler = withMcpAuth(limited, verify, { required: true });

export { handler as GET, handler as POST, handler as DELETE };
