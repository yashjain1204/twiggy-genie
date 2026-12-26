import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Dish, Restaurant, User } from "@/db/schema";
import { DELIVERY_FEE, HIGH_VALUE_LIMIT, MAX_QTY_PER_DISH } from "./config";
import { checkDish } from "./diet";
import { CommerceError } from "./errors";
import { getRestaurant } from "./menu";
import { outOfCityWarning, travelFor } from "./views";

type CartLine = { dish: Dish; quantity: number };

/** Raw cart rows. */
export async function loadCart(userId: string): Promise<{ restaurant: Restaurant | null; lines: CartLine[] }> {
  const rows = await db
    .select({ dish: schema.dishes, quantity: schema.cartItems.quantity })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .where(eq(schema.cartItems.userId, userId));
  if (rows.length === 0) return { restaurant: null, lines: [] };
  return { restaurant: await getRestaurant(rows[0].dish.restaurantId), lines: rows };
}

export function cartView(user: User, restaurant: Restaurant | null, lines: CartLine[]) {
  const subtotal = lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);
  const deliveryFee = lines.length ? DELIVERY_FEE : 0;
  const total = subtotal + deliveryFee;
  const travel = restaurant ? travelFor(user, restaurant).minutes : 0;

  const warnings: string[] = [];
  if (restaurant && !restaurant.isOpen) warnings.push(`${restaurant.name} is now closed; this cart cannot be ordered.`);
  if (restaurant && restaurant.city !== user.city) warnings.push(outOfCityWarning(restaurant, user.city));
  if (total > user.budget && lines.length) warnings.push(`Total ₹${total} is above your budget of ₹${user.budget}.`);
  if (total > HIGH_VALUE_LIMIT) warnings.push(`Total is above ₹${HIGH_VALUE_LIMIT}: the user must confirm this amount explicitly.`);

  return {
    restaurant: restaurant ? { id: restaurant.id, name: restaurant.name, city: restaurant.city, is_open: restaurant.isOpen } : null,
    items: lines.map((l) => ({
      dish_id: l.dish.id,
      name: l.dish.name,
      price: l.dish.price,
      quantity: l.quantity,
      line_total: l.dish.price * l.quantity,
      veg_type: l.dish.vegType,
      spice_level: l.dish.spiceLevel,
      allergens: l.dish.allergens,
    })),
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    total,
    eta_minutes: lines.length ? Math.max(...lines.map((l) => l.dish.prepMinutes)) + travel : null,
    budget: user.budget,
    over_budget: lines.length > 0 && total > user.budget,
    requires_high_value_ack: total > HIGH_VALUE_LIMIT,
    warnings,
  };
}

export type CartView = ReturnType<typeof cartView>;

export async function viewCart(user: User): Promise<CartView> {
  const { restaurant, lines } = await loadCart(user.id);
  return cartView(user, restaurant, lines);
}

function assertQuantity(q: number, { allowZero }: { allowZero: boolean }) {
  const min = allowZero ? 0 : 1;
  if (!Number.isInteger(q) || q < min || q > MAX_QTY_PER_DISH) {
    throw new CommerceError("INVALID_QUANTITY", `Quantity must be a whole number from ${min} to ${MAX_QTY_PER_DISH}.`);
  }
}

/** Throws if the user may not eat this dish. Used on every cart write, preview and order. */
export function assertDishAllowed(dish: Dish, user: User) {
  const check = checkDish(dish, user);
  if (check.allowed) return;
  const code = check.allergenConflicts.length ? "ALLERGEN_CONFLICT" : "DIET_CONFLICT";
  throw new CommerceError(code, `${dish.name} can't be added: ${check.reasons.join(", ")}. Suggest a safe alternative instead.`, {
    dish_id: dish.id,
    reasons: check.reasons,
  });
}

export function assertRestaurantOpen(r: Restaurant) {
  if (!r.isOpen) throw new CommerceError("RESTAURANT_CLOSED", `${r.name} is closed and can't take orders. Suggest another restaurant.`, { restaurant_id: r.id });
}

async function getDish(dishId: string): Promise<Dish> {
  const [d] = await db.select().from(schema.dishes).where(eq(schema.dishes.id, dishId.trim().toUpperCase()));
  if (!d) throw new CommerceError("NOT_FOUND", `No dish with id ${dishId}.`);
  return d;
}

export async function clearCart(user: User): Promise<CartView> {
  await db.batch([
    db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id)),
    db.delete(schema.carts).where(eq(schema.carts.userId, user.id)),
  ]);
  return cartView(user, null, []);
}

/** Adds `quantity` of a dish (on top of any already in the cart). */
export async function addToCart(user: User, dishId: string, quantity: number, replaceCart = false): Promise<CartView> {
  assertQuantity(quantity, { allowZero: false });
  const dish = await getDish(dishId);
  assertDishAllowed(dish, user);
  const restaurant = await getRestaurant(dish.restaurantId);
  assertRestaurantOpen(restaurant);

  const cart = await loadCart(user.id);
  if (cart.restaurant && cart.restaurant.id !== restaurant.id) {
    if (!replaceCart) {
      throw new CommerceError(
        "CART_HAS_OTHER_RESTAURANT",
        `The cart has items from ${cart.restaurant.name}. A cart can only hold one restaurant: ask the user whether to replace it, then call again with replace_cart=true.`,
        { cart_restaurant_id: cart.restaurant.id },
      );
    }
    await clearCart(user);
    cart.lines = [];
  }

  const existing = cart.lines.find((l) => l.dish.id === dish.id)?.quantity ?? 0;
  if (existing + quantity > MAX_QTY_PER_DISH) {
    throw new CommerceError("INVALID_QUANTITY", `At most ${MAX_QTY_PER_DISH} of one dish per order (cart already has ${existing}).`);
  }

  await db.batch([
    db
      .insert(schema.carts)
      .values({ userId: user.id, restaurantId: restaurant.id })
      .onConflictDoUpdate({ target: schema.carts.userId, set: { restaurantId: restaurant.id, updatedAt: new Date() } }),
    db
      .insert(schema.cartItems)
      .values({ userId: user.id, dishId: dish.id, quantity })
      .onConflictDoUpdate({ target: [schema.cartItems.userId, schema.cartItems.dishId], set: { quantity: existing + quantity } }),
  ]);
  return viewCart(user);
}

/** Sets a dish's quantity; 0 removes it. */
export async function updateCartItem(user: User, dishId: string, quantity: number): Promise<CartView> {
  assertQuantity(quantity, { allowZero: true });
  const dish = await getDish(dishId);
  const where = and(eq(schema.cartItems.userId, user.id), eq(schema.cartItems.dishId, dish.id));
  const [line] = await db.select().from(schema.cartItems).where(where);
  if (!line) throw new CommerceError("ITEM_NOT_IN_CART", `${dish.name} is not in the cart.`);

  if (quantity === 0) {
    await db.delete(schema.cartItems).where(where);
    const rest = await loadCart(user.id);
    if (rest.lines.length === 0) await clearCart(user);
  } else {
    assertDishAllowed(dish, user); // the profile may have changed since it was added
    await db.update(schema.cartItems).set({ quantity }).where(where);
  }
  return viewCart(user);
}
