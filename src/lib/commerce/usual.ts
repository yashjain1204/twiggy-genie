import type { Order } from "@/db/schema";

// "Your usual": the restaurant ordered from most often, and its dishes ordered most often.
// Pure, so it can be tested without a database.

export type UsualPick = {
  restaurantId: string;
  orderCount: number;
  lastOrderedAt: Date;
  dishes: { dishId: string; name: string; quantity: number; timesOrdered: number }[];
};

type PastOrder = Pick<Order, "restaurantId" | "items" | "placedAt" | "cancelledAt">;

export function pickUsual(orders: PastOrder[], maxDishes = 3): UsualPick | null {
  const valid = orders.filter((o) => !o.cancelledAt).sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());
  if (!valid.length) return null;

  // Most orders wins; on a tie, the most recently used restaurant (valid is newest first).
  const counts = new Map<string, number>();
  for (const o of valid) counts.set(o.restaurantId, (counts.get(o.restaurantId) ?? 0) + 1);
  const restaurantId = [...counts.entries()].reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];
  const fromIt = valid.filter((o) => o.restaurantId === restaurantId);

  // Dishes by how many orders included them; quantity from the latest order; ties go to the more recent dish.
  const dishes = new Map<string, UsualPick["dishes"][number] & { firstSeen: number }>();
  fromIt.forEach((o, index) => {
    for (const item of o.items) {
      const d = dishes.get(item.dishId);
      if (d) d.timesOrdered += 1;
      else dishes.set(item.dishId, { dishId: item.dishId, name: item.name, quantity: item.quantity, timesOrdered: 1, firstSeen: index });
    }
  });

  return {
    restaurantId,
    orderCount: fromIt.length,
    lastOrderedAt: fromIt[0].placedAt,
    dishes: [...dishes.values()]
      .sort((a, b) => b.timesOrdered - a.timesOrdered || a.firstSeen - b.firstSeen)
      .slice(0, maxDishes)
      .map((d) => ({ dishId: d.dishId, name: d.name, quantity: d.quantity, timesOrdered: d.timesOrdered })),
  };
}
