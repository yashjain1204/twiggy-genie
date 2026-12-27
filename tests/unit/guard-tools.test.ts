import { describe, expect, it } from "vitest";
import type { ToolSet, UIMessage } from "ai";
import { guardTools } from "@/lib/agent/genie";

const user = (text: string): UIMessage => ({ id: "u", role: "user", parts: [{ type: "text", text }] });
const ok = { content: [{ type: "text", text: JSON.stringify({ item_count: 1 }) }], structuredContent: { item_count: 1 } };

function fakeTools(log: string[]): ToolSet {
  const tool = (name: string) => ({
    inputSchema: { type: "object" },
    execute: async () => {
      log.push(name);
      return ok;
    },
  });
  return { add_to_cart: tool("add_to_cart"), preview_order: tool("preview_order") } as unknown as ToolSet;
}

const call = (tools: ToolSet, name: string) => tools[name].execute!({}, { toolCallId: "x", messages: [] } as never);

describe("guardTools", () => {
  it("refuses add_to_cart for a request with no food signal", async () => {
    const log: string[] = [];
    const result = (await call(guardTools(fakeTools(log), [user("something nice")]), "add_to_cart")) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(log).toEqual([]);
  });

  it("allows it when the user gave a signal", async () => {
    const log: string[] = [];
    await call(guardTools(fakeTools(log), [user("something spicy under 300")]), "add_to_cart");
    expect(log).toEqual(["add_to_cart"]);
  });

  it("runs tool calls one after another, in order", async () => {
    const log: string[] = [];
    const tools = guardTools(fakeTools(log), [user("paneer")]);
    await Promise.all([call(tools, "add_to_cart"), call(tools, "preview_order")]);
    expect(log).toEqual(["add_to_cart", "preview_order"]);
  });
});
