"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EMPTY_PROFILE, ProfileFields } from "@/components/ProfileFields";

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, ...profile }),
    });
    setBusy(false);
    if (!res.ok) return setError((await res.json()).error ?? "Sign up failed");
    router.push("/profile");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-xl">
      <form onSubmit={submit} className="card space-y-4">
        <h1 className="text-2xl font-bold">Create your Twiggy account</h1>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password (8+ characters)</label>
            <input id="password" type="password" minLength={8} className="input" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
        </div>
        <ProfileFields values={profile} onChange={setProfile} />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Creating account…" : "Sign up"}</button>
        <p className="text-center text-sm text-stone-600">
          Already have an account? <Link href="/login" className="font-medium text-brand-600">Log in</Link>
        </p>
      </form>
    </div>
  );
}
