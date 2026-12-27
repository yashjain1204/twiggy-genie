import { describe, expect, it } from "vitest";
import { pickUsual } from "@/lib/commerce/usual";

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 12));
const item = (dishId: string, quantity = 1) => ({ dishId, name: `Dish ${dishId}`, price: 200, quantity, prepMinutes: 15 });
const order = (restaurantId: string, d: number, items: ReturnType<typeof item>[], cancelled = false) => ({
  restaurantId,
  placedAt: day(d),
  cancelledAt: cancelled ? day(d) : null,
  items,
});

describe("pickUsual", () => {
  it("returns null with no orders", () => {
    expect(pickUsual([])).toBeNull();
  });

  it("picks the most-ordered restaurant and its most-ordered dishes", () => {
    const usual = pickUsual([
      order("R001", 1, [item("D1"), item("D2")]),
      order("R001", 3, [item("D1", 2)]),
      order("R002", 5, [item("D9")]),
    ]);
    expect(usual?.restaurantId).toBe("R001");
    expect(usual?.orderCount).toBe(2);
    expect(usual?.lastOrderedAt).toEqual(day(3));
    expect(usual?.dishes.map((d) => [d.dishId, d.timesOrdered, d.quantity])).toEqual([
      ["D1", 2, 2], // quantity from the latest order
      ["D2", 1, 1],
    ]);
  });

  it("breaks a tie between restaurants by the most recent order", () => {
    const usual = pickUsual([order("R001", 1, [item("D1")]), order("R002", 4, [item("D9")])]);
    expect(usual?.restaurantId).toBe("R002");
  });

  it("ignores cancelled orders", () => {
    const usual = pickUsual([order("R001", 1, [item("D1")]), order("R002", 2, [item("D9")], true), order("R002", 3, [item("D9")], true)]);
    expect(usual?.restaurantId).toBe("R001");
    expect(pickUsual([order("R002", 2, [item("D9")], true)])).toBeNull();
  });

  it("keeps at most three dishes", () => {
    const usual = pickUsual([order("R001", 1, [item("D1"), item("D2"), item("D3"), item("D4")])]);
    expect(usual?.dishes).toHaveLength(3);
  });
});
