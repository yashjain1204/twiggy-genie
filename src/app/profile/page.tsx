import { redirect } from "next/navigation";
import { getCurrentUser, publicProfile } from "@/lib/auth/session";
import { ProfileEditor } from "./ProfileEditor";

export default async function ProfilePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <ProfileEditor user={publicProfile(user)} />;
}
