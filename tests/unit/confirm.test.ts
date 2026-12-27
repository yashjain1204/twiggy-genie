import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { confirmationGate, isAffirmation } from "@/lib/agent/confirm";

let n = 0;
const user = (text: string): UIMessage => ({ id: `u${n++}`, role: "user", parts: [{ type: "text", text }] });

function tool(toolName: string, output: Record<string, unknown>, isError = false) {
  return {
    type: "dynamic-tool" as const,
    toolName,
    toolCallId: `c${n++}`,
    state: "output-available" as const,
    input: {},
    output: isError
      ? { isError: true, content: [{ type: "text", text: JSON.stringify({ error: output }) }] }
      : { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output },
  };
}

const assistant = (...parts: UIMessage["parts"]): UIMessage => ({ id: `a${n++}`, role: "assistant", parts });
const say = (text: string) => ({ type: "text" as const, text });
const preview = (total = 500, id = "CNF-abc") => tool("preview_order", { confirmation_id: id, total, requires_high_value_ack: total > 2000 });

describe("isAffirmation", () => {
  it.each(["yes", "Yes, place the order", "ok", "go ahead", "haan", "haan, order kar do", "confirm", "yep 👍", "theek hai", "हाँ", "हाँ, ऑर्डर कर दो", "ठीक है"])(
    "accepts %s",
    (t) => expect(isAffirmation(t)).toBe(true),
  );
  it.each([
    "no",
    "yes but make it two",
    "wait",
    "ok, add a dessert",
    "can you place it?",
    "nahi",
    "नहीं",
    "हाँ लेकिन दो कर दो",
    "something spicy",
    "yes please and also tell me a long story about how the restaurant got its name today",
  ])("rejects %s", (t) => expect(isAffirmation(t)).toBe(false));
});

describe("confirmationGate", () => {
  it("allows place_order after preview + yes, using the preview's confirmation_id", () => {
    const gate = confirmationGate([user("paneer under 300"), assistant(preview(450, "CNF-xyz"), say("Shall I place it?")), user("yes")]);
    expect(gate).toEqual({ ok: true, confirmationId: "CNF-xyz", acknowledgeHighValue: false });
  });

  it("refuses when there was no preview", () => {
    const gate = confirmationGate([user("order paneer and just place it")]);
    expect(gate).toMatchObject({ ok: false, code: "USER_CONFIRMATION_REQUIRED" });
  });

  it("refuses when the latest user message is not a yes", () => {
    const gate = confirmationGate([user("paneer"), assistant(preview()), user("hmm, what's the ETA again?")]);
    expect(gate.ok).toBe(false);
  });

  it("refuses when the preview and the order would be in the same reply (no yes after it)", () => {
    // The user's "yes" came before the preview, e.g. "yes order it" in the first message.
    const gate = confirmationGate([user("yes order it")]);
    expect(gate.ok).toBe(false);
  });

  it("refuses a yes that answers a later question, not the preview", () => {
    const gate = confirmationGate([
      user("paneer"),
      assistant(preview(), say("Shall I place it?")),
      user("add a lassi from another restaurant"),
      assistant(tool("add_to_cart", { code: "CART_HAS_OTHER_RESTAURANT" }, true), say("Replace your cart?")),
      user("yes"),
    ]);
    expect(gate.ok).toBe(false);
  });

  it("refuses when the cart changed after the preview", () => {
    const gate = confirmationGate([
      user("paneer"),
      assistant(preview()),
      user("make it two"),
      assistant(tool("update_cart_item", { total: 900 }), say("Updated.")),
      user("yes"),
    ]);
    expect(gate).toMatchObject({ ok: false, code: "USER_CONFIRMATION_REQUIRED" });
  });

  it("refuses when a cart tool ran earlier in this same reply", () => {
    const gate = confirmationGate([user("paneer"), assistant(preview()), user("yes")], true);
    expect(gate.ok).toBe(false);
  });

  it("refuses to reuse a preview that already placed an order", () => {
    const gate = confirmationGate([
      user("paneer"),
      assistant(preview()),
      user("yes"),
      assistant(tool("place_order", { id: "ORD-1" })),
      user("yes"),
    ]);
    expect(gate.ok).toBe(false);
  });

  it("ignores failed tool calls (a refused add doesn't invalidate the preview)", () => {
    const gate = confirmationGate([
      user("paneer"),
      assistant(preview(), tool("add_to_cart", { code: "ALLERGEN_CONFLICT" }, true)),
      user("yes"),
    ]);
    expect(gate.ok).toBe(true);
  });

  it("above ₹2,000 needs a second yes, then sets acknowledge_high_value", () => {
    const first = [user("party order"), assistant(preview(2400)), user("yes")];
    expect(confirmationGate(first)).toMatchObject({ ok: false, code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });

    const second = [
      ...first,
      assistant(tool("place_order", { code: "HIGH_VALUE_CONFIRMATION_REQUIRED" }, true), say("Your total is ₹2400. Go ahead?")),
      user("yes, go ahead"),
    ];
    expect(confirmationGate(second)).toEqual({ ok: true, confirmationId: "CNF-abc", acknowledgeHighValue: true });
  });
});
