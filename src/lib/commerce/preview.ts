import { randomBytes } from "node:crypto";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { CONFIRMATION_TTL_MS, HIGH_VALUE_LIMIT } from "./config";
import { assertDishAllowed, assertRestaurantOpen, cartView, loadCart } from "./cart";
import { cartHash } from "./hash";
import { CommerceError } from "./errors";

/**
 * Re-validates the whole cart and issues a short-lived, single-use
 * confirmation id bound to this user and this exact cart.
 */
export async function previewOrder(user: User) {
  const { restaurant, lines } = await loadCart(user.id);
  if (!restaurant || lines.length === 0) throw new CommerceError("CART_EMPTY", "The cart is empty. Add dishes before previewing.");

  assertRestaurantOpen(restaurant);
  for (const l of lines) assertDishAllowed(l.dish, user); // the profile may have changed since items were added

  const cart = cartView(user, restaurant, lines);
  const confirmationId = `CNF-${randomBytes(16).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  await db.insert(schema.orderPreviews).values({
    confirmationId,
    userId: user.id,
    cartHash: cartHash(restaurant.id, lines.map((l) => ({ dishId: l.dish.id, quantity: l.quantity }))),
    subtotal: cart.subtotal,
    total: cart.total,
    requiresHighValueAck: cart.requires_high_value_ack,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    ...cart,
    delivery_address: user.address,
    message: cart.requires_high_value_ack
      ? `Show this preview to the user. The total ₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}: ask them to confirm this amount explicitly. Only after they say yes, call place_order with this confirmation_id and acknowledge_high_value=true.`
      : "Show this preview to the user and ask them to confirm. Only after they say yes, call place_order with this confirmation_id.",
  };
}

export type PreviewView = Awaited<ReturnType<typeof previewOrder>>;
