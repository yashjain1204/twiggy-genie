"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ProfileFields, type ProfileValues } from "@/components/ProfileFields";

type Props = { user: ProfileValues & { email: string } };

export function ProfileEditor({ user }: Props) {
  const router = useRouter();
  const { email, ...initial } = user;
  const [profile, setProfile] = useState<ProfileValues>(initial);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    setBusy(false);
    setStatus(res.ok ? { ok: true, text: "Profile saved" } : { ok: false, text: (await res.json()).error });
    if (res.ok) router.refresh();
  }

  async function revealToken() {
    const res = await fetch("/api/token");
    if (res.ok) setToken((await res.json()).token);
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <form onSubmit={save} className="card space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Your profile</h1>
          <p className="text-sm text-stone-500">{email}</p>
        </div>
        <ProfileFields values={profile} onChange={setProfile} />
        {status && <p className={`text-sm ${status.ok ? "text-green-700" : "text-red-600"}`}>{status.text}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
      </form>

      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Use Twiggy from your AI assistant</h2>
        <p className="text-sm text-stone-600">
          Connect Claude Desktop, Cursor or MCP Inspector to <code className="rounded bg-stone-100 px-1">/mcp</code> with this
          personal bearer token. It expires in 7 days. Keep it private: it can order food on your account.
        </p>
        {token ? (
          <div className="space-y-2">
            <textarea readOnly className="input h-24 font-mono text-xs" value={token} />
            <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(token)}>
              Copy token
            </button>
          </div>
        ) : (
          <button type="button" className="btn-secondary" onClick={revealToken}>
            Show my MCP token
          </button>
        )}
      </section>
    </div>
  );
}
