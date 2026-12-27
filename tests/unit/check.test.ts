import { describe, expect, it } from "vitest";
import type { LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { replyProblem, userHasSignal } from "@/lib/agent/check";

const reply = (text: string): LanguageModelV4StreamPart[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
];

const prompt = (toolOutput: string, user = "egg fried rice please"): LanguageModelV4Prompt => [
  { role: "system", content: "You are Genie. budget: ₹500 per order" },
  { role: "user", content: [{ type: "text", text: user }] },
  { role: "assistant", content: [{ type: "text", text: "Earlier I said ₹999." }] },
  {
    role: "tool",
    content: [{ type: "tool-result", toolCallId: "1", toolName: "search_restaurants", output: { type: "text", value: toolOutput } }],
  },
];

const searchResult = "R073 Tadka Cafe\n  - D0042 Schezwan Fried Rice ₹249 | veg | ETA 25 min";

describe("replyProblem", () => {
  it("accepts prices that came from tool results, and simple sums of them", () => {
    expect(replyProblem(reply("Schezwan Fried Rice is ₹249; two would be ₹498, ₹528 with delivery."), prompt(searchResult))).toBeNull();
  });

  it("accepts the budget difference and numbers the user gave", () => {
    expect(replyProblem(reply("That's ₹249, well under ₹500."), prompt(searchResult))).toBeNull();
    expect(replyProblem(reply("Nothing under ₹150, sorry."), prompt("NO MATCH", "a dessert under 150"))).toBeNull();
  });

  it("rejects a price no tool returned", () => {
    expect(replyProblem(reply("Try Chicken Fried Rice for ₹180."), prompt(searchResult))).toMatch(/₹180/);
  });

  it("does not trust Genie's own earlier numbers", () => {
    expect(replyProblem(reply("As I said, ₹999."), prompt(searchResult))).toMatch(/₹999/);
  });

  it("reads prices from JSON tool results too", () => {
    expect(replyProblem(reply("Total ₹373."), prompt(JSON.stringify({ total: 373, items: [{ price: 343 }] })))).toBeNull();
  });

  it("rejects a reply that names a tool instead of calling it", () => {
    expect(replyProblem(reply("Adding it now. [preview_order]"), prompt(searchResult))).toMatch(/named a tool/);
  });

  it("rejects an empty reply", () => {
    expect(replyProblem(reply("…"), prompt(searchResult))).toMatch(/empty/);
  });

  it("first step of a reply: must look something up, except for small talk", () => {
    const fresh = (said: string): LanguageModelV4Prompt => [
      { role: "system", content: "You are Genie." },
      { role: "user", content: [{ type: "text", text: said }] },
    ];
    expect(replyProblem(reply("Spicy (e.g. Paneer Tikka) or mild?"), fresh("jain food, gluten free"))).toMatch(/Look things up/);
    expect(replyProblem(reply("You're welcome!"), fresh("thanks!"))).toBeNull();
  });

  it("a specific search with matches: picking is Genie's job, unless the user asked a question", () => {
    const afterSearch = (said: string, input: Record<string, unknown>, output: string): LanguageModelV4Prompt => [
      { role: "system", content: "You are Genie." },
      { role: "user", content: [{ type: "text", text: said }] },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "s1", toolName: "search_restaurants", input }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "s1", toolName: "search_restaurants", output: { type: "text", value: output } }] },
    ];
    const ask = reply("Gulab Jamun ₹126 or Fruit Custard ₹124. Which one would you like?");
    const found = "3 open restaurant(s) match\n  - D1 Gulab Jamun ₹126\n  - D2 Fruit Custard ₹124";
    expect(replyProblem(ask, afterSearch("a dessert under 150", { cuisine: "Desserts", max_price: 150 }, found))).toMatch(/Choose the single best/);
    expect(replyProblem(ask, afterSearch("which desserts are there?", { cuisine: "Desserts" }, found))).toBeNull();
    expect(replyProblem(ask, afterSearch("something nice", { veg_only: true }, found))).toBeNull(); // vague: asking is right
    expect(replyProblem(ask, afterSearch("something nice", { query: "chaat" }, found))).toBeNull(); // even if the model made up a query
    expect(userHasSignal("kuch bhi accha")).toBe(false);
    expect(userHasSignal("jain food, gluten free")).toBe(true);
    const none = reply("There are no desserts in Hyderabad. Would something else do?");
    expect(replyProblem(none, afterSearch("a dessert under 150", { cuisine: "Desserts" }, "NO MATCH: nothing"))).toBeNull();
  });

  it("accepts any step that calls a tool", () => {
    const parts: LanguageModelV4StreamPart[] = [...reply("₹1 invented"), { type: "tool-call", toolCallId: "x", toolName: "add_to_cart", input: "{}" }];
    expect(replyProblem(parts, prompt(searchResult))).toBeNull();
  });
});
