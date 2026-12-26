import { createHash } from "node:crypto";

/** Fingerprint of the cart contents; a preview is only valid for the exact cart it was made from. */
export function cartHash(restaurantId: string | null, lines: { dishId: string; quantity: number }[]): string {
  const body = [restaurantId ?? "", ...lines.map((l) => `${l.dishId}:${l.quantity}`).sort()].join("|");
  return createHash("sha256").update(body).digest("hex");
}
