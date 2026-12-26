import { describe, expect, it } from "vitest";
import { checkDish } from "@/lib/commerce/diet";

const dish = (vegType: "veg" | "egg" | "nonveg", jainFriendly = false, allergens: string[] = []) => ({ vegType, jainFriendly, allergens });
const user = (diet: "veg" | "jain" | "eggetarian" | "nonveg", allergens: string[] = []) => ({ diet, allergens });

describe("checkDish: diet rules", () => {
  const cases: [Parameters<typeof user>[0], ReturnType<typeof dish>, boolean][] = [
    ["veg", dish("veg"), true],
    ["veg", dish("egg"), false],
    ["veg", dish("nonveg"), false],
    ["eggetarian", dish("veg"), true],
    ["eggetarian", dish("egg"), true],
    ["eggetarian", dish("nonveg"), false],
    ["jain", dish("veg", true), true],
    ["jain", dish("veg", false), false],
    ["jain", dish("egg", true), false],
    ["jain", dish("nonveg", true), false],
    ["nonveg", dish("veg"), true],
    ["nonveg", dish("egg"), true],
    ["nonveg", dish("nonveg"), true],
  ];
  it.each(cases)("%s user, %o -> allowed=%s", (diet, d, allowed) => {
    expect(checkDish(d, user(diet)).allowed).toBe(allowed);
  });
});

describe("checkDish: allergens", () => {
  it("blocks a dish containing one of the user's allergens", () => {
    const c = checkDish(dish("veg", false, ["peanut", "dairy"]), user("nonveg", ["peanut"]));
    expect(c.allowed).toBe(false);
    expect(c.allergenConflicts).toEqual(["peanut"]);
    expect(c.dietConflict).toBeNull();
    expect(c.reasons).toEqual(["contains peanut"]);
  });

  it("allows a dish whose allergens the user does not have", () => {
    expect(checkDish(dish("veg", false, ["dairy"]), user("veg", ["peanut"])).allowed).toBe(true);
  });

  it("reports both diet and allergen conflicts", () => {
    const c = checkDish(dish("nonveg", false, ["shellfish"]), user("veg", ["shellfish"]));
    expect(c.dietConflict).toBe("not vegetarian");
    expect(c.allergenConflicts).toEqual(["shellfish"]);
    expect(c.reasons).toHaveLength(2);
  });

  it("names tree nuts readably", () => {
    expect(checkDish(dish("veg", false, ["tree_nut"]), user("veg", ["tree_nut"])).reasons).toEqual(["contains tree nuts"]);
  });
});
