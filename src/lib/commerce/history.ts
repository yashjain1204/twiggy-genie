import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { checkDish } from "./diet";
import { getRestaurant } from "./menu";
import { listOrders } from "./orders";
import { pickUsual } from "./usual";

/**
 * The user's usual order, re-checked against their current profile: a dish that
 * now breaks their diet or allergies (or left the menu) is reported, never offered.
 */
export async function usualOrder(user: User) {
  const pick = pickUsual(await listOrders(user, 20));
  if (!pick) return null;

  const restaurant = await getRestaurant(pick.restaurantId);
  const rows = await db.select().from(schema.dishes).where(inArray(schema.dishes.id, pick.dishes.map((d) => d.dishId)));
  const dishes = pick.dishes.map((d) => {
    const row = rows.find((r) => r.id === d.dishId);
    const check = row ? checkDish(row, user) : undefined;
    return { ...d, price: row?.price ?? 0, safe: check?.allowed ?? false, reasons: check ? check.reasons : ["no longer on the menu"] };
  });

  return {
    restaurant: { id: restaurant.id, name: restaurant.name, isOpen: restaurant.isOpen, city: restaurant.city },
    orderCount: pick.orderCount,
    lastOrderedAt: pick.lastOrderedAt,
    safeDishes: dishes.filter((d) => d.safe),
    unsafeDishes: dishes.filter((d) => !d.safe),
  };
}

export type UsualOrder = NonNullable<Awaited<ReturnType<typeof usualOrder>>>;
