import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { hashPassword } from "@/lib/auth/password";
import { publicProfile, setSessionCookie } from "@/lib/auth/session";
import { profileColumns } from "@/lib/auth/users";
import { firstError, signupSchema } from "@/lib/auth/validation";
import { jsonError, readJson } from "@/lib/http";

export async function POST(req: Request) {
  const parsed = signupSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, firstError(parsed.error));
  const { email, password, ...profile } = parsed.data;

  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (existing) return jsonError(409, "An account with this email already exists");

  const [user] = await db
    .insert(schema.users)
    .values({ email, passwordHash: await hashPassword(password), ...profileColumns(profile) })
    .returning();

  const res = NextResponse.json({ user: publicProfile(user) }, { status: 201 });
  await setSessionCookie(res, user.id);
  return res;
}
