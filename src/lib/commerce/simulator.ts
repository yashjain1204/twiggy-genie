// The order lifecycle is computed from the clock instead of a background job,
// so it works on serverless and is always consistent with placed_at.

export const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];
export type OrderStatus = OrderStage | "CANCELLED";

type SimInput = {
  placedAt: Date;
  cancelledAt: Date | null;
  etaMinutes: number; // simulated minutes from placement to delivery
  maxPrepMinutes: number;
  speed: number; // real-time speed-up
  now?: Date;
};

/** Simulated minute (from placement) at which each stage begins. */
export function stageOffsets(etaMinutes: number, maxPrepMinutes: number): Record<OrderStage, number> {
  const accepted = etaMinutes * 0.05;
  const preparing = etaMinutes * 0.15;
  const outForDelivery = Math.min(Math.max(maxPrepMinutes, etaMinutes * 0.2), etaMinutes * 0.9);
  return { PLACED: 0, ACCEPTED: accepted, PREPARING: preparing, OUT_FOR_DELIVERY: outForDelivery, DELIVERED: etaMinutes };
}

export function simulateOrder({ placedAt, cancelledAt, etaMinutes, maxPrepMinutes, speed, now = new Date() }: SimInput) {
  const offsets = stageOffsets(etaMinutes, maxPrepMinutes);
  const realAt = (simMinutes: number) => new Date(placedAt.getTime() + (simMinutes / speed) * 60_000);
  const simElapsed = ((now.getTime() - placedAt.getTime()) / 60_000) * speed;

  // A cancelled order stops at the stage it had reached when it was cancelled.
  const effectiveElapsed = cancelledAt ? ((cancelledAt.getTime() - placedAt.getTime()) / 60_000) * speed : simElapsed;
  const reached = ORDER_STAGES.filter((s) => offsets[s] <= effectiveElapsed);
  const stage: OrderStage = reached[reached.length - 1] ?? "PLACED";
  const status: OrderStatus = cancelledAt ? "CANCELLED" : stage;

  return {
    status,
    timeline: ORDER_STAGES.map((s) => ({
      status: s,
      at: realAt(offsets[s]).toISOString(),
      done: !cancelledAt && offsets[s] <= simElapsed,
    })),
    minutes_remaining: status === "CANCELLED" ? 0 : Math.max(0, Math.ceil((etaMinutes - simElapsed) / speed)),
    can_cancel: status === "PLACED" || status === "ACCEPTED",
  };
}
