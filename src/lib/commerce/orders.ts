import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Order, User } from "@/db/schema";
import { HIGH_VALUE_LIMIT, simSpeed } from "./config";
import { assertDishAllowed, assertRestaurantOpen, cartView, loadCart } from "./cart";
import { cartHash } from "./hash";
import { CommerceError } from "./errors";
import { getRestaurant } from "./menu";
import { simulateOrder } from "./simulator";

const ORDER_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newOrderId(): string {
  const bytes = randomBytes(8);
  return "ORD-" + Array.from(bytes, (b) => ORDER_ID_ALPHABET[b % ORDER_ID_ALPHABET.length]).join("");
}

const releasePreview = (confirmationId: string) =>
  db.update(schema.orderPreviews).set({ usedAt: null }).where(eq(schema.orderPreviews.confirmationId, confirmationId));

/** Explains why a confirmation id could not be claimed, without revealing other users' ids. */
async function confirmationFailure(user: User, confirmationId: string): Promise<CommerceError> {
  const [p] = await db
    .select()
    .from(schema.orderPreviews)
    .where(and(eq(schema.orderPreviews.confirmationId, confirmationId), eq(schema.orderPreviews.userId, user.id)));
  if (p?.usedAt) return new CommerceError("CONFIRMATION_USED", "This confirmation id was already used. Call preview_order for a new one.");
  if (p) return new CommerceError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again and re-confirm with the user.");
  return new CommerceError("CONFIRMATION_INVALID", "Unknown confirmation id. Call preview_order, show the cart to the user, and use the id it returns.");
}

/**
 * Places an order. Never succeeds without a valid, unused, unexpired
 * confirmation id that belongs to this user and matches the current cart.
 */
export async function placeOrder(user: User, confirmationId: string, acknowledgeHighValue = false) {
  const id = (confirmationId ?? "").trim();
  if (!id) throw new CommerceError("CONFIRMATION_INVALID", "A confirmation id from preview_order is required.");

  // Atomically claim the id: of any number of concurrent calls, at most one gets a row back.
  const [preview] = await db
    .update(schema.orderPreviews)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(schema.orderPreviews.confirmationId, id),
        eq(schema.orderPreviews.userId, user.id),
        isNull(schema.orderPreviews.usedAt),
        gt(schema.orderPreviews.expiresAt, sql`now()`),
      ),
    )
    .returning();
  if (!preview) throw await confirmationFailure(user, id);

  try {
    const { restaurant, lines } = await loadCart(user.id);
    const hash = cartHash(restaurant?.id ?? null, lines.map((l) => ({ dishId: l.dish.id, quantity: l.quantity })));
    if (!restaurant || hash !== preview.cartHash) {
      throw new CommerceError("CART_CHANGED", "The cart changed after the preview. Call preview_order again and show the new cart to the user.");
    }
    if (preview.requiresHighValueAck && !acknowledgeHighValue) {
      throw new CommerceError(
        "HIGH_VALUE_ACK_REQUIRED",
        `The total ₹${preview.total} is above ₹${HIGH_VALUE_LIMIT}. Ask the user to confirm this amount, then call place_order again with acknowledge_high_value=true.`,
      );
    }
    assertRestaurantOpen(restaurant);
    for (const l of lines) assertDishAllowed(l.dish, user);

    const cart = cartView(user, restaurant, lines);
    const orderId = newOrderId();
    await db.batch([
      db.insert(schema.orders).values({
        id: orderId,
        userId: user.id,
        restaurantId: restaurant.id,
        items: lines.map((l) => ({ dishId: l.dish.id, name: l.dish.name, price: l.dish.price, quantity: l.quantity, prepMinutes: l.dish.prepMinutes })),
        subtotal: cart.subtotal,
        deliveryFee: cart.delivery_fee,
        total: cart.total,
        address: user.address, // always the profile address; tools have no address input
        etaMinutes: cart.eta_minutes ?? 0,
        confirmationId: id,
      }),
      db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id)),
      db.delete(schema.carts).where(eq(schema.carts.userId, user.id)),
    ]);
    return orderView(await getOrder(user, orderId), restaurant.name);
  } catch (err) {
    await releasePreview(id); // the id stays usable, e.g. after the user acknowledges a high total
    throw err;
  }
}

async function getOrder(user: User, orderId?: string): Promise<Order> {
  const where = orderId
    ? and(eq(schema.orders.userId, user.id), eq(schema.orders.id, orderId.trim().toUpperCase()))
    : eq(schema.orders.userId, user.id);
  const [order] = await db.select().from(schema.orders).where(where).orderBy(desc(schema.orders.placedAt)).limit(1);
  if (!order) throw new CommerceError("NOT_FOUND", orderId ? `No order ${orderId} on this account.` : "This account has no orders yet.");
  return order;
}

export function orderView(o: Order, restaurantName: string, now = new Date()) {
  const sim = simulateOrder({
    placedAt: o.placedAt,
    cancelledAt: o.cancelledAt,
    etaMinutes: o.etaMinutes,
    maxPrepMinutes: Math.max(0, ...o.items.map((i) => i.prepMinutes ?? 0)),
    speed: simSpeed(),
    now,
  });
  return {
    id: o.id,
    restaurant: { id: o.restaurantId, name: restaurantName },
    items: o.items.map((i) => ({ dish_id: i.dishId, name: i.name, price: i.price, quantity: i.quantity })),
    subtotal: o.subtotal,
    delivery_fee: o.deliveryFee,
    total: o.total,
    delivery_address: o.address,
    placed_at: o.placedAt.toISOString(),
    eta_minutes: o.etaMinutes,
    ...sim,
  };
}

export type OrderView = ReturnType<typeof orderView>;

/** Latest order if no id is given. */
export async function trackOrder(user: User, orderId?: string) {
  const o = await getOrder(user, orderId);
  return orderView(o, (await getRestaurant(o.restaurantId)).name);
}

export async function cancelOrder(user: User, orderId: string) {
  const o = await getOrder(user, orderId);
  const view = orderView(o, (await getRestaurant(o.restaurantId)).name);
  if (!view.can_cancel) {
    throw new CommerceError("CANNOT_CANCEL", `Order ${o.id} is ${view.status} and can no longer be cancelled (only PLACED or ACCEPTED orders can).`);
  }
  const [cancelled] = await db
    .update(schema.orders)
    .set({ cancelledAt: new Date() })
    .where(and(eq(schema.orders.id, o.id), isNull(schema.orders.cancelledAt)))
    .returning();
  if (!cancelled) throw new CommerceError("CANNOT_CANCEL", `Order ${o.id} is already cancelled.`);
  return orderView(cancelled, view.restaurant.name);
}

/** Past orders for preference memory ("your usual"). */
export async function listOrders(user: User, limit = 20) {
  return db.select().from(schema.orders).where(eq(schema.orders.userId, user.id)).orderBy(desc(schema.orders.placedAt)).limit(limit);
}
