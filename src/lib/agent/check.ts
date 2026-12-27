import type { LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";

// Checks one model reply before the user sees it. Models on the free tier sometimes
// invent dishes and prices, or write a tool's name instead of calling it; a reply
// that does either is sent back to the model with a correction (see models.ts).

const TOOL_NAMES = /\b(search_restaurants|get_menu|add_to_cart|update_cart_item|clear_cart|view_cart|preview_order|place_order|track_order|cancel_order)\b/;
const PRICE_FIELD = /\\?"(?:price|line_total|subtotal|total|cheapest_matching_price|delivery_fee)\\?":(\d+)/g;
const RUPEES = /₹\s?(\d[\d,]*)/g;

const toNumber = (s: string) => Number(s.replaceAll(",", ""));
const rupees = (text: string) => [...text.matchAll(RUPEES)].map((m) => toNumber(m[1]));

/** Numbers the reply may use: anything in the instructions, the user's messages or tool results. */
function knownAmounts(prompt: LanguageModelV4Prompt) {
  const known = new Set<number>();
  const prices = new Set<number>();
  let budget = 0;
  for (const m of prompt) {
    if (m.role === "assistant") continue; // Genie's own earlier words don't make a number true
    const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    for (const n of text.match(/\d[\d,]*/g) ?? []) known.add(toNumber(n));
    if (m.role === "tool") {
      for (const p of rupees(text)) prices.add(p);
      for (const match of text.matchAll(PRICE_FIELD)) prices.add(Number(match[1]));
    }
    if (m.role === "system") budget = Number(text.match(/budget: ₹(\d+)/)?.[1] ?? budget);
  }
  // Simple arithmetic on real prices is fine: "2 × ₹115 = ₹230", "+ ₹30 delivery", "₹102 over budget".
  for (const p of prices) {
    for (let q = 1; q <= 20; q++) known.add(p * q).add(p * q + 30);
    if (budget) known.add(Math.abs(p - budget));
  }
  return known;
}

const SMALL_TALK = /^\s*(hi|hello|hey|namaste|thanks|thank you|thx|ok|okay|bye|good (morning|night))\b[\s!.]*$/i;
const USER_ASKS = /\?|^\s*(which|what|where|when|how|show|list|any|is|are|do|does|can|could)\b/i;
const CART_WRITES = new Set(["add_to_cart", "update_cart_item"]);
// Words that carry no food signal: "something nice", "kuch bhi accha", "I want food please".
const VAGUE_WORDS = new Set(
  ("a an the i im i'm me my we us want would like please some something anything food nice good tasty great yummy " +
    "order get give eat have hungry for to of and or with just kuch bhi accha acha achha khana chahiye mujhe")
    .split(" "),
);

/** Whether the user's own words carry a signal (a dish, cuisine, taste, price, time…), judged from the user, not the model. */
export function userHasSignal(text: string): boolean {
  return text
    .toLowerCase()
    .split(/[^a-z0-9'ऀ-ॿ]+/)
    .some((w) => w && !VAGUE_WORDS.has(w));
}

/** In this reply so far: did a search find matches, and was anything added to the cart? */
function thisReply(prompt: LanguageModelV4Prompt) {
  const start = prompt.findLastIndex((m) => m.role === "user");
  const userText = start === -1 ? "" : (prompt[start].content as { type: string; text?: string }[]).map((p) => p.text ?? "").join(" ");
  const searches = new Set<string>();
  let matched = false;
  let addedToCart = false;
  for (const m of prompt.slice(start + 1)) {
    if (m.role === "assistant") {
      for (const p of m.content) {
        if (p.type !== "tool-call") continue;
        if (CART_WRITES.has(p.toolName)) addedToCart = true;
        if (p.toolName === "search_restaurants") searches.add(p.toolCallId);
      }
    }
    if (m.role === "tool") {
      for (const p of m.content) {
        if (p.type === "tool-result" && searches.has(p.toolCallId) && !JSON.stringify(p.output).includes("NO MATCH")) matched = true;
      }
    }
  }
  return { userText, matched, addedToCart };
}

/** What's wrong with a finished reply, as a correction for the model; null if it's fine. */
export function replyProblem(parts: LanguageModelV4StreamPart[], prompt: LanguageModelV4Prompt): string | null {
  if (parts.some((p) => p.type === "tool-call")) return null;
  const text = parts.map((p) => (p.type === "text-delta" ? p.delta : "")).join("");

  if (!/[a-z0-9]/i.test(text)) return "Your reply was empty. Reply to the user properly.";

  // First step of a reply (nothing looked up yet): food suggestions must come from a lookup, not memory.
  const last = prompt.at(-1);
  if (last?.role === "user") {
    const said = last.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
    if (!SMALL_TALK.test(said)) {
      return "Look things up before answering: call search_restaurants (or view_cart / track_order) first. Never suggest dishes from memory.";
    }
  }

  // A specific request whose search found matches: pick one and add it, don't hand the choice back.
  // Vague requests ("something nice") are meant to get one question, so they're left alone.
  const reply = thisReply(prompt);
  if (reply.matched && !reply.addedToCart && text.includes("?") && !USER_ASKS.test(reply.userText) && userHasSignal(reply.userText)) {
    return "The search found matches. Choose the single best one yourself (fits every constraint, within budget, best rating) and call add_to_cart now instead of asking the user to pick.";
  }

  if (TOOL_NAMES.test(text)) {
    return "Your reply named a tool instead of calling it. Call the tool now (e.g. add_to_cart with the dish id), or reply to the user without mentioning tools.";
  }
  const known = knownAmounts(prompt);
  const invented = rupees(text).filter((n) => !known.has(n));
  if (invented.length) {
    return `Your reply mentions ₹${invented[0]}, which no tool returned. Only mention dishes and prices that came from tool results (search again if you need options). If nothing matches, say so plainly and offer the closest_alternatives from the search result.`;
  }
  return null;
}
