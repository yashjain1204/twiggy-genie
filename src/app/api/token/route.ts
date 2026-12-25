import { NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth/session";
import { signToken } from "@/lib/auth/token";
import { jsonError } from "@/lib/http";

// A logged-in user's personal MCP bearer token (for Claude Desktop, Cursor, MCP Inspector).
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, "Not logged in");
  return NextResponse.json({ token: await signToken(user.id) }, { headers: { "Cache-Control": "no-store" } });
}
