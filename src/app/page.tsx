import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";

const FEATURES = [
  { title: "Just say it", body: "“Something spicy under ₹300 in 30 minutes, no peanuts.” Genie finds it." },
  { title: "Safe by design", body: "Your allergies and diet are checked in code on every dish, not left to the AI." },
  { title: "You approve every order", body: "Genie always shows the cart and waits for your “yes” before placing it." },
  { title: "Works in any AI assistant", body: "Connect Claude Desktop, Cursor or any MCP client to Twiggy's /mcp server." },
];

export default async function Home() {
  const user = await getCurrentUser();
  return (
    <div className="space-y-12 py-6">
      <section className="space-y-5 text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Twiggy · 6 cities · 120 restaurants</p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Order food by just asking.</h1>
        <p className="mx-auto max-w-2xl text-lg text-stone-600">
          Genie is Twiggy&apos;s AI ordering assistant. Tell it what you feel like, and it builds a cart that respects your
          diet, allergies and budget.
        </p>
        <div className="flex justify-center gap-3">
          {user ? (
            <Link href="/profile" className="btn-primary">Go to your profile</Link>
          ) : (
            <>
              <Link href="/signup" className="btn-primary">Sign up</Link>
              <Link href="/login" className="btn-secondary">Log in</Link>
            </>
          )}
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <div key={f.title} className="card">
            <h2 className="font-semibold">{f.title}</h2>
            <p className="mt-1 text-sm text-stone-600">{f.body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
