import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getUserFromRequest, publicProfile } from "@/lib/auth/session";
import { profileColumns } from "@/lib/auth/users";
import { firstError, profileSchema } from "@/lib/auth/validation";
import { jsonError, readJson } from "@/lib/http";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, "Not logged in");
  return NextResponse.json({ user: publicProfile(user) });
}

export async function PUT(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, "Not logged in");

  const parsed = profileSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, firstError(parsed.error));

  const [updated] = await db
    .update(schema.users)
    .set(profileColumns(parsed.data))
    .where(eq(schema.users.id, user.id))
    .returning();
  return NextResponse.json({ user: publicProfile(updated) });
}
