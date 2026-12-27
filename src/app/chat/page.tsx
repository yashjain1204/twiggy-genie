import { redirect } from "next/navigation";
import { getCurrentUser, publicProfile } from "@/lib/auth/session";
import { cityWeather, mealSlot, suggestionChips } from "@/lib/suggestions";
import { ChatApp } from "./ChatApp";

export const metadata = { title: "Chat with Genie · Twiggy" };

export default async function ChatPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const suggestions = suggestionChips(mealSlot(), await cityWeather(user.city), user.budget);
  return <ChatApp profile={publicProfile(user)} suggestions={suggestions} />;
}
