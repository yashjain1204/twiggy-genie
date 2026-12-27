"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import { getToolOrDynamicToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";

// Shapes of the MCP tool results the UI reads (see src/lib/mcp/schemas.ts).
export type CartItem = { dish_id: string; name: string; price: number; quantity: number; line_total: number };
export type Cart = {
  restaurant: { id: string; name: string } | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  budget: number;
  over_budget: boolean;
  requires_high_value_ack: boolean;
  warnings: string[];
};
export type Preview = Cart & { confirmation_id: string; delivery_address: string };
export type Order = {
  id: string;
  restaurant: { id: string; name: string };
  items: { name: string; quantity: number; price: number }[];
  total: number;
  delivery_address: string;
  eta_minutes: number;
  status: string;
  minutes_remaining: number;
};

export type ToolPart = ToolUIPart | DynamicToolUIPart;
type ToolError = { code: string; message: string };

/** Parsed result of a finished tool call: { data } on success, { error } on a refusal. */
export function toolResult(part: ToolPart): { data?: Record<string, unknown>; error?: ToolError } | undefined {
  if (part.state === "output-error") return { error: { code: "ERROR", message: part.errorText } };
  if (part.state !== "output-available") return undefined;
  const out = part.output as { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text?: string }[] };
  if (out?.structuredContent && !out.isError) return { data: out.structuredContent };
  try {
    const parsed = JSON.parse(out?.content?.[0]?.text ?? "{}");
    return out?.isError ? { error: parsed.error ?? { code: "ERROR", message: "Refused" } } : { data: parsed };
  } catch {
    return { error: { code: "ERROR", message: out?.content?.[0]?.text ?? "Unknown result" } };
  }
}

const TOOL_LABEL: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read menu",
  add_to_cart: "Added to cart",
  update_cart_item: "Updated cart",
  clear_cart: "Cleared cart",
  view_cart: "Checked cart",
  preview_order: "Prepared preview",
  place_order: "Placed order",
  track_order: "Tracked order",
  cancel_order: "Cancelled order",
};

function summary(name: string, data: Record<string, unknown>): string {
  switch (name) {
    case "search_restaurants":
      return `${data.total_matches} match${data.total_matches === 1 ? "" : "es"} in ${data.city}`;
    case "get_menu": {
      const r = data.restaurant as { name: string };
      return `${r.name}: ${(data.dishes as unknown[]).length} safe dishes${data.hidden_for_your_profile ? `, ${data.hidden_for_your_profile} hidden for you` : ""}`;
    }
    case "add_to_cart":
    case "update_cart_item":
    case "clear_cart":
    case "view_cart":
      return data.item_count ? `${data.item_count} item(s) · ₹${data.total}` : "cart is empty";
    case "preview_order":
      return `₹${data.total} · ${data.eta_minutes} min`;
    case "place_order":
    case "track_order":
    case "cancel_order":
      return `${data.id} · ${String(data.status).replaceAll("_", " ").toLowerCase()}`;
    default:
      return "done";
  }
}

/** Collapsible chip showing one tool call: name, arguments, result summary, ✓ / ✗. */
export function ToolChip({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  const name = getToolOrDynamicToolName(part);
  const result = toolResult(part);
  const icon = !result ? "…" : result.error ? "✗" : "✓";
  const text = !result ? "running" : result.error ? result.error.message : summary(name, result.data ?? {});
  const tone = !result ? "border-stone-200 text-stone-500" : result.error ? "border-red-200 bg-red-50 text-red-800" : "border-stone-200 bg-stone-50 text-stone-700";

  return (
    <div className={`rounded-lg border text-xs ${tone}`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left">
        <span className={`font-bold ${result?.error ? "text-red-600" : result ? "text-green-600" : "animate-pulse"}`}>{icon}</span>
        <span className="font-semibold">{TOOL_LABEL[name] ?? name}</span>
        <span className="min-w-0 flex-1 truncate">{text}</span>
        <span className="text-stone-400">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <pre className="max-h-64 overflow-auto border-t border-stone-200 bg-white px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-stone-600">
          {`${name}(${JSON.stringify(part.input ?? {})})\n\n${JSON.stringify(result?.error ?? result?.data ?? "…", null, 2)}`}
        </pre>
      )}
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 text-sm leading-relaxed [&_li]:ml-4 [&_ol]:list-decimal [&_strong]:font-semibold [&_ul]:list-disc">
      <ReactMarkdown>{text}</ReactMarkdown>
    </div>
  );
}

function Lines({ items }: { items: { name: string; quantity: number; price: number }[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {items.map((i) => (
        <li key={i.name} className="flex justify-between gap-3">
          <span>
            {i.quantity} × {i.name}
          </span>
          <span className="tabular-nums">₹{i.price * i.quantity}</span>
        </li>
      ))}
    </ul>
  );
}

/** The real preview from preview_order, with Yes / Edit buttons on the latest one. */
export function PreviewCard({ preview, active, onYes, onEdit }: { preview: Preview; active: boolean; onYes: () => void; onEdit: () => void }) {
  return (
    <div className="rounded-xl border-2 border-brand-500 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Order preview · {preview.restaurant?.name}</p>
      <div className="mt-2">
        <Lines items={preview.items} />
      </div>
      <div className="mt-3 space-y-1 border-t border-stone-200 pt-2 text-sm">
        <div className="flex justify-between text-stone-600">
          <span>Delivery fee</span>
          <span className="tabular-nums">₹{preview.delivery_fee}</span>
        </div>
        <div className="flex justify-between font-semibold">
          <span>Total</span>
          <span className="tabular-nums">₹{preview.total}</span>
        </div>
        <p className="text-stone-600">
          Arrives in ~{preview.eta_minutes} min · {preview.delivery_address}
        </p>
      </div>
      {preview.warnings.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
          {preview.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
      {active && (
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn-primary" onClick={onYes}>
            Yes, place order
          </button>
          <button type="button" className="btn-secondary" onClick={onEdit}>
            Edit
          </button>
        </div>
      )}
    </div>
  );
}

export function OrderCard({ order }: { order: Order }) {
  return (
    <div className="rounded-xl border border-green-300 bg-green-50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-green-700">Order placed · {order.id}</p>
      <p className="mt-1 text-sm">
        {order.restaurant.name} · ₹{order.total} · ETA ~{order.eta_minutes} min
      </p>
      <p className="text-xs text-stone-600">Status: {order.status.replaceAll("_", " ").toLowerCase()}</p>
    </div>
  );
}

/** Live cart: refreshed by the chat page whenever a cart tool finishes. */
export function CartPanel({ cart }: { cart: Cart | null }) {
  if (!cart) return <p className="text-sm text-stone-500">Loading cart…</p>;
  if (!cart.items.length) return <p className="text-sm text-stone-500">Your cart is empty. Ask Genie for something!</p>;
  const pct = Math.min(100, Math.round((cart.total / cart.budget) * 100));
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">{cart.restaurant?.name}</p>
      <Lines items={cart.items} />
      <div className="space-y-1 border-t border-stone-200 pt-2 text-sm">
        <div className="flex justify-between text-stone-600">
          <span>Subtotal</span>
          <span className="tabular-nums">₹{cart.subtotal}</span>
        </div>
        <div className="flex justify-between text-stone-600">
          <span>Delivery</span>
          <span className="tabular-nums">₹{cart.delivery_fee}</span>
        </div>
        <div className="flex justify-between font-semibold">
          <span>Total</span>
          <span className="tabular-nums">₹{cart.total}</span>
        </div>
        {cart.eta_minutes != null && <p className="text-stone-600">ETA ~{cart.eta_minutes} min</p>}
      </div>
      <div>
        <div className="flex justify-between text-xs text-stone-500">
          <span>Budget</span>
          <span>
            ₹{cart.total} / ₹{cart.budget}
          </span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-200">
          <div className={`h-full ${cart.over_budget ? "bg-red-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} />
        </div>
      </div>
      {cart.warnings.length > 0 && (
        <ul className="space-y-1 text-xs text-amber-800">
          {cart.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
