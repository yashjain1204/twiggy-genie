import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { signToken, verifyToken } from "./token";

export const SESSION_COOKIE = "twiggy_session";
const WEEK_SECONDS = 7 * 24 * 60 * 60;

async function userFromToken(token: string | undefined | null): Promise<User | null> {
  if (!token) return null;
  const userId = await verifyToken(token);
  if (!userId) return null;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  return user ?? null;
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/** API routes: accepts `Authorization: Bearer <token>` (MCP, scripts) or the session cookie (browser). */
export async function getUserFromRequest(req: Request): Promise<User | null> {
  const bearer = bearerToken(req);
  if (bearer) return userFromToken(bearer);
  return userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
}

/** The raw token behind the request (bearer header or session cookie), e.g. to call /mcp as this user. */
export async function requestToken(req: Request): Promise<string | null> {
  return bearerToken(req) ?? (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

/** Server components: reads the session cookie. */
export async function getCurrentUser(): Promise<User | null> {
  return userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function setSessionCookie(res: NextResponse, userId: string) {
  res.cookies.set(SESSION_COOKIE, await signToken(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: WEEK_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

/** Profile fields safe to send to the browser (never the password hash). */
export function publicProfile(u: User) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    address: u.address,
    city: u.city,
    diet: u.diet,
    allergens: u.allergens,
    budget: u.budget,
  };
}
