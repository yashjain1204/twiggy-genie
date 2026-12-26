export type CommerceErrorCode =
  | "NOT_FOUND"
  | "ALLERGEN_CONFLICT"
  | "DIET_CONFLICT"
  | "RESTAURANT_CLOSED"
  | "CART_HAS_OTHER_RESTAURANT"
  | "INVALID_QUANTITY"
  | "ITEM_NOT_IN_CART"
  | "CART_EMPTY"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_ACK_REQUIRED"
  | "CANNOT_CANCEL";

/**
 * A rule refused the request. The message is written for the agent to relay
 * to the user, so it says what happened and what to do next.
 */
export class CommerceError extends Error {
  constructor(
    public readonly code: CommerceErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CommerceError";
  }
}
