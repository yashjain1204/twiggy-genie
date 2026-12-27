"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { getToolOrDynamicToolName, isToolUIPart, type UIMessage } from "ai";
import { CartPanel, Markdown, OrderTracker, PreviewCard, ToolChip, toolResult, type Cart, type Order, type Preview, type ToolPart } from "./parts";
import { useVoice, type VoiceLang } from "./voice";

type Profile = { name: string; city: string; diet: string; allergens: string[]; budget: number };

const DIET_LABEL: Record<string, string> = { veg: "Veg", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-veg" };
// Tools whose result can change the cart panel.
const CART_EFFECT = new Set(["add_to_cart", "update_cart_item", "clear_cart", "place_order", "cancel_order"]);
const ORDER_TOOLS = new Set(["place_order", "track_order", "cancel_order"]);

function toolParts(m: UIMessage): ToolPart[] {
  return m.parts.filter(isToolUIPart);
}

/** Successful result of the last call to `tool` in a message, if any. */
function lastResult(m: UIMessage, tool: string) {
  const part = toolParts(m).findLast((p) => getToolOrDynamicToolName(p) === tool);
  return part ? toolResult(part) : undefined;
}

export function ChatApp({ profile, suggestions }: { profile: Profile; suggestions: { context: string; chips: string[] } }) {
  const { messages, sendMessage, status, error, regenerate, clearError } = useChat();
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<Cart | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  // Voice: speak a request (English or Hindi); replies are read aloud when 🔊 is on.
  const [voiceLang, setVoiceLang] = useState<VoiceLang>("en-IN");
  const [readAloud, setReadAloud] = useState(false);
  const voice = useVoice((text) => {
    setReadAloud(true); // spoke to Genie, so hear the answer too
    send(text);
  });

  // Refresh the cart panel whenever a cart-changing tool call finishes.
  const cartVersion = useMemo(
    () => messages.flatMap(toolParts).filter((p) => CART_EFFECT.has(getToolOrDynamicToolName(p)) && toolResult(p)).length,
    [messages],
  );
  useEffect(() => {
    fetch("/api/cart", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setCart)
      .catch(() => {});
  }, [cartVersion]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, status]);

  function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    clearError();
    sendMessage({ text: t });
    setInput("");
  }

  const lastAssistant = messages.findLast((m) => m.role === "assistant");

  // Read each finished reply aloud.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && status === "ready" && readAloud && lastAssistant) {
      voice.speak(lastAssistant.parts.map((p) => (p.type === "text" ? p.text : "")).join(" "));
    }
    wasBusy.current = busy;
  }, [status, busy, readAloud, lastAssistant, voice]);

  // Only the newest card for each order follows it live (one stream per order).
  const liveTracker = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      for (const p of toolParts(m)) {
        if (!ORDER_TOOLS.has(getToolOrDynamicToolName(p))) continue;
        const id = (toolResult(p)?.data as Order | undefined)?.id;
        if (id) map.set(id, m.id);
      }
    }
    return map;
  }, [messages]);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <section className="card flex h-[75dvh] flex-col p-0 lg:h-[calc(100dvh-9rem)]">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="space-y-4 py-6 text-center">
              <p className="text-lg font-semibold">Hi{profile.name ? ` ${profile.name}` : ""}! What are you in the mood for?</p>
              <p className="text-sm text-stone-500">Genie only suggests dishes that fit your diet and allergies, and always asks before ordering.</p>
              <p className="text-sm font-medium text-stone-700">
                {suggestions.context} in {profile.city}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {suggestions.chips.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-sm hover:border-brand-500 hover:text-brand-700">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.role === "user") {
              return (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-3.5 py-2 text-sm whitespace-pre-wrap text-white">
                    {m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}
                  </p>
                </div>
              );
            }
            const isLatest = m.id === lastAssistant?.id;
            const preview = lastResult(m, "preview_order")?.data as Preview | undefined;
            const placed = lastResult(m, "place_order");
            const order = (placed?.data ?? lastResult(m, "track_order")?.data ?? lastResult(m, "cancel_order")?.data) as Order | undefined;
            const needsAmountOk = placed?.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED";
            return (
              <div key={m.id} className="max-w-[92%] space-y-2">
                {toolParts(m).length > 0 && (
                  <div className="space-y-1">
                    {toolParts(m).map((p) => (
                      <ToolChip key={p.toolCallId} part={p} />
                    ))}
                  </div>
                )}
                {m.parts.map((p, i) => (p.type === "text" && p.text.trim() ? <Markdown key={i} text={p.text} /> : null))}
                {preview && !placed?.data && (
                  <PreviewCard
                    preview={preview}
                    active={isLatest && !busy}
                    onYes={() => send("Yes, place the order")}
                    onEdit={() => {
                      setInput("Change: ");
                      inputRef.current?.focus();
                    }}
                  />
                )}
                {needsAmountOk && isLatest && !busy && (
                  <button type="button" className="btn-primary" onClick={() => send("Yes, go ahead with this amount")}>
                    Yes, I confirm the amount
                  </button>
                )}
                {order && <OrderTracker key={`${m.id}-${order.id}`} initial={order} live={liveTracker.get(order.id) === m.id} />}
              </div>
            );
          })}

          {status === "submitted" && <p className="animate-pulse text-sm text-stone-500">Genie is thinking…</p>}
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {error.message || "Something went wrong."}{" "}
              <button type="button" className="font-semibold underline" onClick={() => regenerate()}>
                Try again
              </button>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {voice.error && <p className="border-t border-stone-200 px-3 pt-2 text-xs text-red-700">{voice.error}</p>}
        <form
          className="flex items-center gap-2 border-t border-stone-200 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          {voice.canListen && (
            <>
              <button
                type="button"
                onClick={() => (voice.listening ? voice.stop() : voice.listen(voiceLang))}
                disabled={busy}
                className={`btn-secondary shrink-0 px-3 ${voice.listening ? "animate-pulse border-red-400 text-red-600" : ""}`}
                aria-label={voice.listening ? "Stop listening" : "Speak your order"}
                title={voice.listening ? "Stop listening" : "Speak your order"}
              >
                🎤
              </button>
              <button
                type="button"
                onClick={() => setVoiceLang(voiceLang === "en-IN" ? "hi-IN" : "en-IN")}
                className="shrink-0 rounded-md border border-stone-300 px-2 py-1 text-xs font-semibold text-stone-600 hover:border-brand-500"
                title="Language you speak in"
                aria-label={`Speaking language: ${voiceLang === "en-IN" ? "English" : "Hindi"}. Click to switch.`}
              >
                {voiceLang === "en-IN" ? "EN" : "हिं"}
              </button>
            </>
          )}
          <textarea
            ref={inputRef}
            rows={1}
            value={voice.listening ? voice.interim || "Listening…" : input}
            readOnly={voice.listening}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            placeholder={voice.canListen ? "Type, or tap 🎤 and speak" : "e.g. paneer biryani under ₹350"}
            className="input resize-none"
            aria-label="Message Genie"
          />
          {voice.canSpeak && (
            <button
              type="button"
              onClick={() => {
                if (readAloud) voice.silence();
                setReadAloud(!readAloud);
              }}
              className={`btn-secondary shrink-0 px-3 ${readAloud ? "border-brand-500 text-brand-700" : ""}`}
              aria-label={readAloud ? "Stop reading replies aloud" : "Read replies aloud"}
              title={readAloud ? "Replies are read aloud" : "Read replies aloud"}
            >
              {readAloud ? "🔊" : "🔈"}
            </button>
          )}
          <button type="submit" className="btn-primary" disabled={busy || !input.trim()}>
            Send
          </button>
        </form>
      </section>

      <aside className="space-y-4">
        <div className="card p-4">
          <h2 className="text-sm font-semibold">Your cart</h2>
          <div className="mt-3">
            <CartPanel cart={cart} />
          </div>
        </div>
        <div className="card p-4 text-sm">
          <h2 className="font-semibold">Ordering for</h2>
          <p className="mt-1 text-stone-600">
            {DIET_LABEL[profile.diet] ?? profile.diet} · {profile.allergens.length ? `no ${profile.allergens.join(", ").replaceAll("_", " ")}` : "no allergies"} · ₹
            {profile.budget} budget · {profile.city}
          </p>
          <Link href="/profile" className="mt-2 inline-block text-brand-700 hover:underline">
            Edit profile
          </Link>
        </div>
      </aside>
    </div>
  );
}
