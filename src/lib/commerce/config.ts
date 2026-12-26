// Business constants. Assumptions are documented in ARCHITECTURE.md.
export const DELIVERY_FEE = 30; // flat, rupees
export const HIGH_VALUE_LIMIT = 2000; // totals above this need a second, explicit confirmation
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // preview_order ids live 10 minutes
export const RIDER_SPEED_KMPH = 20; // city traffic average
export const MAX_QTY_PER_DISH = 20;
export const SEARCH_LIMIT = 10;
export const EVAL_USER_TTL_HOURS = 24;

/** Order simulator speed-up: 10 means a 40-minute order completes in ~4 real minutes. */
export function simSpeed(): number {
  const n = Number(process.env.SIM_SPEED);
  return Number.isFinite(n) && n > 0 ? n : 10;
}
