import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { verifyPassword } from "@/lib/auth/password";
import { publicProfile, setSessionCookie } from "@/lib/auth/session";
import { loginSchema } from "@/lib/auth/validation";
import { jsonError, readJson } from "@/lib/http";

// Same message for unknown email and wrong password, so attackers can't probe which emails exist.
const INVALID = "Invalid email or password";

export async function POST(req: Request) {
  const parsed = loginSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, INVALID);

  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, parsed.data.email));
  if (!user?.passwordHash || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return jsonError(401, INVALID);
  }

  const res = NextResponse.json({ user: publicProfile(user) });
  await setSessionCookie(res, user.id);
  return res;
}
