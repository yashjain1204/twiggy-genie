import type { Dish, User } from "@/db/schema";

type DishFacts = Pick<Dish, "vegType" | "jainFriendly" | "allergens">;
type Profile = Pick<User, "diet" | "allergens">;

export type DishCheck = {
  allowed: boolean;
  dietConflict: string | null; // e.g. "not vegetarian"
  allergenConflicts: string[]; // dataset allergen names, e.g. ["peanut"]
  reasons: string[]; // human-readable, e.g. ["not vegetarian", "contains peanut"]
};

const ALLERGEN_NAMES: Record<string, string> = { tree_nut: "tree nuts" };
export const allergenName = (a: string) => ALLERGEN_NAMES[a] ?? a;

function dietConflict(dish: DishFacts, diet: Profile["diet"]): string | null {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg" ? null : dish.vegType === "egg" ? "contains egg (not vegetarian)" : "not vegetarian";
    case "eggetarian":
      return dish.vegType === "nonveg" ? "not eggetarian (contains meat or fish)" : null;
    case "jain":
      return dish.jainFriendly && dish.vegType === "veg" ? null : "not Jain-friendly";
    case "nonveg":
      return null;
  }
}

/**
 * The single source of truth for "may this user eat this dish?".
 * Every search result, menu entry, cart add, preview and order goes through it.
 */
export function checkDish(dish: DishFacts, user: Profile): DishCheck {
  const diet = dietConflict(dish, user.diet);
  const allergenConflicts = dish.allergens.filter((a) => user.allergens.includes(a));
  const reasons = [...(diet ? [diet] : []), ...allergenConflicts.map((a) => `contains ${allergenName(a)}`)];
  return { allowed: reasons.length === 0, dietConflict: diet, allergenConflicts, reasons };
}
