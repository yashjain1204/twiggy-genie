import { NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth/session";
import { viewCart } from "@/lib/commerce";
import { jsonError } from "@/lib/http";

/** The logged-in user's cart, for the chat page's live cart panel. */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, "Not logged in");
  return NextResponse.json(await viewCart(user), { headers: { "Cache-Control": "no-store" } });
}
