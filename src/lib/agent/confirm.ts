import { getToolOrDynamicToolName, isToolUIPart, type UIMessage } from "ai";

// Genie may only place an order the user has just said "yes" to. This is
// checked here in code, from the conversation, before place_order reaches MCP.

/** Tools that change the cart (so an earlier preview no longer matches it). */
export const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "clear_cart"]);

const AFFIRM =
  /\b(y|yes|yess|yeah|yea|yep|yup|ya|ok|okay|okk|sure|confirm|confirmed|proceed|go ahead|place it|place the order|place order|place my order|order it|do it|haan|haa|han|ha|hanji|haan ji|ji|ji haan|theek hai|thik hai|kar do|kardo|chalo|sounds good|looks good|perfect|done)\b/;
// Anything that hedges, edits or refuses makes the message not a confirmation.
const VETO =
  /\b(no|not|nope|nah|dont|don't|do not|wait|but|change|instead|remove|add|make|swap|replace|cancel|without|extra|another|more|less|nahi|nahin|na|mat|ruko|hold|stop|later|first|why|what|how)\b/;

// Hindi in Devanagari (what voice input in Hindi produces). \b doesn't work for Devanagari, so plain matches.
const AFFIRM_HI = /(हाँ|हां|हा|जी|ठीक है|ठीक|कर दो|करदो|ओके|चलो|बिल्कुल)/;
const VETO_HI = /(नहीं|नही|मत|रुको|लेकिन|पर |बदल|हटा|और|कैंसल)/;

/** "yes", "haan, order kar do", "हाँ, ऑर्डर कर दो" -> true. "yes but make it two", "नहीं" -> false. */
export function isAffirmation(text: string): boolean {
  const t = text.toLowerCase().replace(/[!.,:;।👍🙏✅]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!t || t.includes("?") || t.split(" ").length > 10) return false;
  return (AFFIRM.test(t) || AFFIRM_HI.test(t)) && !VETO.test(t) && !VETO_HI.test(t);
}

export function messageText(m: UIMessage): string {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();
}

type McpResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };

/** Structured result of an MCP tool call (falls back to parsing the text content). */
export function toolData(output: unknown): Record<string, unknown> | undefined {
  const r = output as McpResult | undefined;
  if (!r || typeof r !== "object") return undefined;
  if (r.structuredContent) return r.structuredContent;
  const text = r.content?.find((c) => c.type === "text")?.text;
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

type Event =
  | { kind: "user"; affirm: boolean }
  | { kind: "tool"; name: string; ok: boolean; data?: Record<string, unknown>; code?: string };

/** The conversation as a flat list of user messages and finished tool calls. */
function events(messages: UIMessage[]): Event[] {
  const out: Event[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ kind: "user", affirm: isAffirmation(messageText(m)) });
    if (m.role !== "assistant") continue;
    for (const p of m.parts) {
      if (!isToolUIPart(p) || (p.state !== "output-available" && p.state !== "output-error")) continue;
      const ok = p.state === "output-available" && !(p.output as McpResult | undefined)?.isError;
      const data = p.state === "output-available" ? toolData(p.output) : undefined;
      const code = ok ? undefined : ((data?.error as { code?: string } | undefined)?.code ?? undefined);
      out.push({ kind: "tool", name: getToolOrDynamicToolName(p), ok, data: ok ? data : undefined, code });
    }
  }
  return out;
}

export type Gate =
  | { ok: true; confirmationId: string; acknowledgeHighValue: boolean }
  | { ok: false; code: string; message: string };

/**
 * Decides whether place_order may run. When it may, Genie calls it straight
 * away instead of leaving it to the model. `messages` is the history up to and
 * including the user's latest message; `cartChangedThisTurn` is set when a
 * cart tool already ran in the current reply.
 */
export function confirmationGate(messages: UIMessage[], cartChangedThisTurn = false): Gate {
  const refuse = (code: string, message: string): Gate => ({ ok: false, code, message });
  const ev = events(messages);

  const last = messages.at(-1);
  if (!last || last.role !== "user" || !isAffirmation(messageText(last))) {
    return refuse(
      "USER_CONFIRMATION_REQUIRED",
      "The user has not confirmed. Call preview_order, show the summary (items, total, ETA, address) and ask them to reply 'yes'. Do not call place_order until they do.",
    );
  }

  // The "yes" must answer Genie's previous reply: that reply showed the preview,
  // or (above ₹2,000) asked the user to confirm the amount.
  const previous = messages.at(-2);
  const answersPreview =
    previous?.role === "assistant" &&
    events([previous]).some(
      (e) =>
        e.kind === "tool" &&
        ((e.name === "preview_order" && e.ok) || (e.name === "place_order" && !e.ok && e.code === "HIGH_VALUE_CONFIRMATION_REQUIRED")),
    );
  const previewAt = ev.findLastIndex((e) => e.kind === "tool" && e.name === "preview_order" && e.ok);
  if (!answersPreview || previewAt === -1) {
    return refuse(
      "USER_CONFIRMATION_REQUIRED",
      "The user's yes does not answer an order preview. Call preview_order, show the summary and wait for their 'yes' to it.",
    );
  }
  const preview = ev[previewAt] as Extract<Event, { kind: "tool" }>;
  const after = ev.slice(previewAt + 1);

  if (cartChangedThisTurn || after.some((e) => e.kind === "tool" && e.ok && CART_TOOLS.has(e.name))) {
    return refuse("USER_CONFIRMATION_REQUIRED", "The cart changed after the last preview. Call preview_order again and ask the user to confirm the new summary.");
  }
  if (after.some((e) => e.kind === "tool" && e.ok && e.name === "place_order")) {
    return refuse("USER_CONFIRMATION_REQUIRED", "That preview was already used for an order. Call preview_order for a new order.");
  }

  const confirmationId = String(preview.data?.confirmation_id ?? "");
  if (!confirmationId) return refuse("USER_CONFIRMATION_REQUIRED", "The preview has no confirmation_id. Call preview_order again.");

  // Above ₹2,000 the user must say yes twice: once to the preview, once more to the amount.
  const yeses = after.filter((e) => e.kind === "user" && e.affirm).length;
  if (preview.data?.requires_high_value_ack && yeses < 2) {
    return refuse(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `The total is ₹${preview.data.total}, above ₹2,000. Ask the user to confirm this exact amount (e.g. "Your total is ₹${preview.data.total}. Shall I go ahead?"). Place the order only after they say yes again.`,
    );
  }

  return { ok: true, confirmationId, acknowledgeHighValue: Boolean(preview.data?.requires_high_value_ack) };
}
