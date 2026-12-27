import { redirect } from "next/navigation";
import { getCurrentUser, publicProfile } from "@/lib/auth/session";
import { ChatApp } from "./ChatApp";

export const metadata = { title: "Chat with Genie · Twiggy" };

export default async function ChatPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <ChatApp profile={publicProfile(user)} />;
}
