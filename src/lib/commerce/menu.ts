import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { checkDish } from "./diet";
import { CommerceError } from "./errors";
import { dishView, outOfCityWarning, restaurantView, travelFor } from "./views";

export type MenuFilters = { max_price?: number; spice_min?: number; spice_max?: number; veg_only?: boolean };

export async function getRestaurant(id: string) {
  const [r] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id.trim().toUpperCase()));
  if (!r) throw new CommerceError("NOT_FOUND", `No restaurant with id ${id}.`);
  return r;
}

/**
 * A restaurant's menu, showing only dishes safe for the user. Unsafe dishes
 * are counted (with reasons) so the agent can explain why something is missing.
 */
export async function getMenu(user: User, restaurantId: string, f: MenuFilters = {}) {
  const r = await getRestaurant(restaurantId);
  const dishes = await db.select().from(schema.dishes).where(eq(schema.dishes.restaurantId, r.id));
  const travel = travelFor(user, r).minutes;

  const hiddenReasons: Record<string, number> = {};
  let hidden = 0;
  const visible = dishes.filter((d) => {
    const check = checkDish(d, user);
    if (!check.allowed) {
      hidden++;
      for (const reason of check.reasons) hiddenReasons[reason] = (hiddenReasons[reason] ?? 0) + 1;
      return false;
    }
    if (f.veg_only && d.vegType !== "veg") return false;
    if (f.max_price != null && d.price > f.max_price) return false;
    if (f.spice_min != null && d.spiceLevel < f.spice_min) return false;
    if (f.spice_max != null && d.spiceLevel > f.spice_max) return false;
    return true;
  });

  const warnings: string[] = [];
  if (!r.isOpen) warnings.push(`${r.name} is closed and cannot take orders right now.`);
  if (r.city !== user.city) warnings.push(outOfCityWarning(r, user.city));

  return {
    restaurant: restaurantView(r, user),
    dishes: visible.sort((a, b) => b.rating - a.rating).map((d) => dishView(d, travel)),
    hidden_for_your_profile: hidden,
    hidden_reasons: hiddenReasons,
    warnings,
  };
}
