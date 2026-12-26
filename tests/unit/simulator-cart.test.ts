import { describe, expect, it } from "vitest";
import { simulateOrder, stageOffsets } from "@/lib/commerce/simulator";
import { cartHash } from "@/lib/commerce/hash";

const placedAt = new Date("2026-01-15T10:00:00Z");
// 40-minute order at 10x speed: delivered 4 real minutes after placement.
const at = (realSeconds: number, cancelledAfter?: number) =>
  simulateOrder({
    placedAt,
    cancelledAt: cancelledAfter != null ? new Date(placedAt.getTime() + cancelledAfter * 1000) : null,
    etaMinutes: 40,
    maxPrepMinutes: 20,
    speed: 10,
    now: new Date(placedAt.getTime() + realSeconds * 1000),
  });

describe("order simulator", () => {
  it("stage offsets are in lifecycle order", () => {
    const o = stageOffsets(40, 20);
    expect(o.PLACED).toBeLessThan(o.ACCEPTED);
    expect(o.ACCEPTED).toBeLessThan(o.PREPARING);
    expect(o.PREPARING).toBeLessThan(o.OUT_FOR_DELIVERY);
    expect(o.OUT_FOR_DELIVERY).toBeLessThan(o.DELIVERED);
  });

  it("keeps order even when prep is very short", () => {
    const o = stageOffsets(40, 1);
    expect(o.PREPARING).toBeLessThan(o.OUT_FOR_DELIVERY);
  });

  it("walks PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED", () => {
    expect(at(0).status).toBe("PLACED");
    expect(at(15).status).toBe("ACCEPTED"); // 2.5 sim min (>= 5% of 40)
    expect(at(60).status).toBe("PREPARING"); // 10 sim min
    expect(at(150).status).toBe("OUT_FOR_DELIVERY"); // 25 sim min (> 20 min prep)
    expect(at(240).status).toBe("DELIVERED");
    expect(at(240).minutes_remaining).toBe(0);
  });

  it("only PLACED and ACCEPTED can be cancelled", () => {
    expect(at(0).can_cancel).toBe(true);
    expect(at(15).can_cancel).toBe(true);
    expect(at(60).can_cancel).toBe(false);
  });

  it("a cancelled order stays CANCELLED", () => {
    const s = at(300, 5);
    expect(s.status).toBe("CANCELLED");
    expect(s.can_cancel).toBe(false);
    expect(s.timeline.every((t) => !t.done)).toBe(true);
  });
});

describe("cartHash", () => {
  it("ignores line order but not quantities or restaurant", () => {
    const a = cartHash("R001", [{ dishId: "D1", quantity: 1 }, { dishId: "D2", quantity: 2 }]);
    const b = cartHash("R001", [{ dishId: "D2", quantity: 2 }, { dishId: "D1", quantity: 1 }]);
    expect(a).toBe(b);
    expect(cartHash("R001", [{ dishId: "D1", quantity: 2 }, { dishId: "D2", quantity: 2 }])).not.toBe(a);
    expect(cartHash("R002", [{ dishId: "D1", quantity: 1 }, { dishId: "D2", quantity: 2 }])).not.toBe(a);
  });
});
