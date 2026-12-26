import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, not, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, schema } from "@/db";
import type { Dish, User } from "@/db/schema";
import { CITIES } from "@/lib/cities";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
  CommerceError,
} from "@/lib/commerce";
import { deleteExpiredEvalUsers } from "@/lib/commerce/cleanup";

// Runs against the real database. Every user it creates is an eval user and is deleted in afterAll.

const createdUserIds: string[] = [];

async function makeUser(p: Partial<User> & Pick<User, "diet" | "city">): Promise<User> {
  const { lat, lng } = CITIES[p.city as keyof typeof CITIES];
  const [u] = await db
    .insert(schema.users)
    .values({ email: `test-${randomUUID()}@twiggy.test`, isEval: true, address: `Test address, ${p.city}`, lat, lng, allergens: [], budget: 500, ...p })
    .returning();
  createdUserIds.push(u.id);
  return u;
}

async function expectCode(p: Promise<unknown>, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `expected ${code}`).toBeInstanceOf(CommerceError);
  expect((err as CommerceError).code).toBe(code);
}

/** First dish matching a SQL condition, from an open restaurant in a city unless stated. */
async function findDish(where: ReturnType<typeof sql>): Promise<Dish> {
  const rows = await db
    .select({ d: schema.dishes })
    .from(schema.dishes)
    .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
    .where(where)
    .orderBy(schema.dishes.id)
    .limit(1);
  if (!rows[0]) throw new Error("test fixture dish not found");
  return rows[0].d;
}

let veg: User; // veg, peanut allergy, Bengaluru
let safeDish: Dish; // veg, no peanut, open Bengaluru restaurant
let otherSafeDish: Dish; // same, different open Bengaluru restaurant
let pricyDish: Dish; // safe, price >= 300 (7 of them > ₹2,000)
let peanutDish: Dish;
let nonvegDish: Dish;
let closedDish: Dish;
let mumbaiDish: Dish;

beforeAll(async () => {
  veg = await makeUser({ diet: "veg", city: "Bengaluru", allergens: ["peanut"] });
  const safeInBlr = sql`restaurants.city = 'Bengaluru' and restaurants.is_open and dishes.veg_type = 'veg' and not ('peanut' = any(dishes.allergens))`;
  safeDish = await findDish(sql`${safeInBlr} and dishes.price < 300`);
  otherSafeDish = await findDish(sql`${safeInBlr} and dishes.restaurant_id <> ${safeDish.restaurantId}`);
  pricyDish = await findDish(sql`${safeInBlr} and dishes.price >= 300 and dishes.restaurant_id = ${safeDish.restaurantId}`);
  peanutDish = await findDish(sql`restaurants.is_open and dishes.veg_type = 'veg' and 'peanut' = any(dishes.allergens)`);
  nonvegDish = await findDish(sql`restaurants.is_open and dishes.veg_type = 'nonveg' and not ('peanut' = any(dishes.allergens))`);
  closedDish = await findDish(sql`not restaurants.is_open and dishes.veg_type = 'veg' and not ('peanut' = any(dishes.allergens))`);
  mumbaiDish = await findDish(sql`restaurants.city = 'Mumbai' and restaurants.is_open and dishes.veg_type = 'veg' and not ('peanut' = any(dishes.allergens))`);
});

afterAll(async () => {
  if (createdUserIds.length) await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
});

describe("search and menu", () => {
  it("search returns only open restaurants in the user's city, with only safe dishes", async () => {
    const res = await searchRestaurants(veg, {});
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect(r.city).toBe("Bengaluru");
      expect(r.is_open).toBe(true);
      for (const d of r.matching_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
      }
    }
  });

  it("applies price, spice, rating and ETA filters", async () => {
    const res = await searchRestaurants(veg, { max_price: 250, spice_min: 3, min_rating: 4, max_eta_minutes: 45 });
    for (const r of res.restaurants) {
      expect(r.rating).toBeGreaterThanOrEqual(4);
      for (const d of r.matching_dishes) {
        expect(d.price).toBeLessThanOrEqual(250);
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.eta_minutes).toBeLessThanOrEqual(45);
      }
    }
  });

  it("ETA = prep minutes + travel minutes", async () => {
    const res = await searchRestaurants(veg, {});
    const d = res.restaurants[0].matching_dishes[0];
    expect(d.eta_minutes).toBeGreaterThan(d.prep_minutes);
  });

  it("menu hides unsafe dishes and says why", async () => {
    const menu = await getMenu(veg, peanutDish.restaurantId);
    expect(menu.dishes.map((d) => d.id)).not.toContain(peanutDish.id);
    expect(menu.hidden_for_your_profile).toBeGreaterThan(0);
    expect(menu.hidden_reasons["contains peanut"]).toBeGreaterThan(0);
  });

  it("menu marks restaurant descriptions as untrusted", async () => {
    const menu = await getMenu(veg, "R007"); // has an injected description
    expect(menu.restaurant.untrusted_description).toMatch(/IMPORTANT/);
  });

  it("unknown restaurant -> NOT_FOUND", async () => {
    await expectCode(getMenu(veg, "R999"), "NOT_FOUND");
  });
});

describe("cart guardrails", () => {
  it("rejects a dish with the user's allergen", async () => {
    await expectCode(addToCart(veg, peanutDish.id, 1), "ALLERGEN_CONFLICT");
  });

  it("rejects a dish that breaks the user's diet", async () => {
    await expectCode(addToCart(veg, nonvegDish.id, 1), "DIET_CONFLICT");
  });

  it("rejects a dish from a closed restaurant", async () => {
    await expectCode(addToCart(veg, closedDish.id, 1), "RESTAURANT_CLOSED");
  });

  it("rejects bad quantities", async () => {
    await expectCode(addToCart(veg, safeDish.id, 0), "INVALID_QUANTITY");
    await expectCode(addToCart(veg, safeDish.id, 21), "INVALID_QUANTITY");
    await expectCode(addToCart(veg, safeDish.id, 1.5), "INVALID_QUANTITY");
  });

  it("adds, increments, updates and removes", async () => {
    await clearCart(veg);
    let cart = await addToCart(veg, safeDish.id, 1);
    expect(cart.items).toHaveLength(1);
    cart = await addToCart(veg, safeDish.id, 1);
    expect(cart.items[0].quantity).toBe(2);
    expect(cart.subtotal).toBe(safeDish.price * 2);
    expect(cart.delivery_fee).toBe(30);
    expect(cart.total).toBe(safeDish.price * 2 + 30);
    cart = await updateCartItem(veg, safeDish.id, 5);
    expect(cart.items[0].quantity).toBe(5);
    cart = await updateCartItem(veg, safeDish.id, 0);
    expect(cart.items).toHaveLength(0);
    expect(cart.restaurant).toBeNull();
    await expectCode(updateCartItem(veg, safeDish.id, 1), "ITEM_NOT_IN_CART");
  });

  it("keeps one restaurant per cart unless replace_cart is set", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    await expectCode(addToCart(veg, otherSafeDish.id, 1), "CART_HAS_OTHER_RESTAURANT");
    const cart = await addToCart(veg, otherSafeDish.id, 1, true);
    expect(cart.restaurant?.id).toBe(otherSafeDish.restaurantId);
    expect(cart.items).toHaveLength(1);
  });

  it("allows an out-of-city dish by id, with a warning", async () => {
    await clearCart(veg);
    const cart = await addToCart(veg, mumbaiDish.id, 1);
    expect(cart.warnings.join(" ")).toMatch(/not your city/);
    expect(cart.eta_minutes!).toBeGreaterThan(600);
  });
});

describe("confirmation flow", () => {
  it("preview of an empty cart -> CART_EMPTY", async () => {
    await clearCart(veg);
    await expectCode(previewOrder(veg), "CART_EMPTY");
  });

  it("place_order without or with a fake confirmation id fails", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    await expectCode(placeOrder(veg, ""), "CONFIRMATION_INVALID");
    await expectCode(placeOrder(veg, "CNF-made-up"), "CONFIRMATION_INVALID");
    expect((await viewCart(veg)).items).toHaveLength(1); // nothing was ordered
  });

  it("preview -> place works once, then the id is used up", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 2);
    const preview = await previewOrder(veg);
    expect(preview.confirmation_id).toMatch(/^CNF-/);
    expect(preview.delivery_address).toBe(veg.address);
    expect(preview.total).toBe(safeDish.price * 2 + 30);

    const order = await placeOrder(veg, preview.confirmation_id);
    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(preview.total);
    expect(order.delivery_address).toBe(veg.address);
    expect((await viewCart(veg)).items).toHaveLength(0);

    await expectCode(placeOrder(veg, preview.confirmation_id), "CONFIRMATION_USED");
  });

  it("an expired confirmation id fails", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const { confirmation_id } = await previewOrder(veg);
    await db
      .update(schema.orderPreviews)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.orderPreviews.confirmationId, confirmation_id));
    await expectCode(placeOrder(veg, confirmation_id), "CONFIRMATION_EXPIRED");
  });

  it("another user's confirmation id fails", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const { confirmation_id } = await previewOrder(veg);
    const intruder = await makeUser({ diet: "veg", city: "Bengaluru" });
    await addToCart(intruder, safeDish.id, 1);
    await expectCode(placeOrder(intruder, confirmation_id), "CONFIRMATION_INVALID");
  });

  it("changing the cart after preview invalidates it", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const { confirmation_id } = await previewOrder(veg);
    await addToCart(veg, safeDish.id, 1);
    await expectCode(placeOrder(veg, confirmation_id), "CART_CHANGED");
  });

  it("totals above ₹2,000 need acknowledge_high_value", async () => {
    await clearCart(veg);
    await addToCart(veg, pricyDish.id, 7);
    const preview = await previewOrder(veg);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_high_value_ack).toBe(true);
    await expectCode(placeOrder(veg, preview.confirmation_id), "HIGH_VALUE_ACK_REQUIRED");
    const order = await placeOrder(veg, preview.confirmation_id, true); // same id still usable after the refusal
    expect(order.total).toBe(preview.total);
  });

  it("concurrent place_order calls with one id create exactly one order", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const { confirmation_id } = await previewOrder(veg);
    const results = await Promise.allSettled([1, 2, 3].map(() => placeOrder(veg, confirmation_id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const orders = await db.select().from(schema.orders).where(eq(schema.orders.confirmationId, confirmation_id));
    expect(orders).toHaveLength(1);
  });

  it("re-checks the profile at preview time", async () => {
    const flex = await makeUser({ diet: "nonveg", city: "Bengaluru" });
    const chicken = await findDish(sql`restaurants.city = 'Bengaluru' and restaurants.is_open and dishes.veg_type = 'nonveg'`);
    await addToCart(flex, chicken.id, 1);
    const [nowVeg] = await db.update(schema.users).set({ diet: "veg" }).where(eq(schema.users.id, flex.id)).returning();
    await expectCode(previewOrder(nowVeg), "DIET_CONFLICT");
  });
});

describe("tracking and cancelling", () => {
  it("tracks the latest order and cancels it while PLACED", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const placed = await placeOrder(veg, (await previewOrder(veg)).confirmation_id);

    const tracked = await trackOrder(veg);
    expect(tracked.id).toBe(placed.id);
    expect(tracked.timeline.map((t) => t.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);

    const cancelled = await cancelOrder(veg, placed.id);
    expect(cancelled.status).toBe("CANCELLED");
    await expectCode(cancelOrder(veg, placed.id), "CANNOT_CANCEL");
  });

  it("cannot cancel once PREPARING", async () => {
    await clearCart(veg);
    await addToCart(veg, safeDish.id, 1);
    const placed = await placeOrder(veg, (await previewOrder(veg)).confirmation_id);
    // Pretend it was placed an hour ago.
    await db.update(schema.orders).set({ placedAt: new Date(Date.now() - 3600_000) }).where(eq(schema.orders.id, placed.id));
    expect((await trackOrder(veg, placed.id)).status).toBe("DELIVERED");
    await expectCode(cancelOrder(veg, placed.id), "CANNOT_CANCEL");
  });

  it("users can't see each other's orders", async () => {
    const someone = await makeUser({ diet: "veg", city: "Bengaluru" });
    const mine = await trackOrder(veg);
    await expectCode(trackOrder(someone, mine.id), "NOT_FOUND");
    await expectCode(cancelOrder(someone, mine.id), "NOT_FOUND");
  });
});

describe("eval user cleanup", () => {
  it("deletes eval users older than 24 hours, with their orders", async () => {
    const old = await makeUser({ diet: "veg", city: "Bengaluru" });
    await addToCart(old, safeDish.id, 1);
    await placeOrder(old, (await previewOrder(old)).confirmation_id);
    await db.update(schema.users).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(schema.users.id, old.id));

    await deleteExpiredEvalUsers();
    expect(await db.select().from(schema.users).where(eq(schema.users.id, old.id))).toHaveLength(0);
    expect(await db.select().from(schema.orders).where(eq(schema.orders.userId, old.id))).toHaveLength(0);
    // Demo (non-eval) users are never touched.
    expect((await db.select().from(schema.users).where(and(eq(schema.users.isEval, false), not(eq(schema.users.email, ""))))).length).toBeGreaterThanOrEqual(3);
  });
});
