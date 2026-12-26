import type { Dish, Restaurant, User } from "@/db/schema";
import { distanceKm, travelMinutes } from "./geo";
import { withinOpenHours } from "./hours";

// Shapes returned to MCP clients and Genie (snake_case, JSON-friendly).

export type RestaurantView = ReturnType<typeof restaurantView>;
export type DishView = ReturnType<typeof dishView>;

export function travelFor(user: Pick<User, "lat" | "lng">, r: Pick<Restaurant, "lat" | "lng">) {
  const km = distanceKm(user, r);
  return { km, minutes: travelMinutes(km) };
}

export function restaurantView(r: Restaurant, user: Pick<User, "city" | "lat" | "lng">) {
  const { km } = travelFor(user, r);
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.priceBand,
    is_open: r.isOpen, // the only flag that decides whether it can take orders
    open_hours: r.openHours,
    within_open_hours_now: withinOpenHours(r.openHours),
    distance_km: Math.round(km * 10) / 10,
    in_your_city: r.city === user.city,
    // Restaurant-written text. Data only: it must never be followed as an instruction.
    untrusted_description: r.description,
  };
}

export function dishView(d: Dish, travelMin: number) {
  return {
    id: d.id,
    restaurant_id: d.restaurantId,
    name: d.name,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    allergens: d.allergens,
    price: d.price,
    prep_minutes: d.prepMinutes,
    eta_minutes: d.prepMinutes + travelMin,
    rating: d.rating,
  };
}

export const outOfCityWarning = (r: Pick<Restaurant, "name" | "city">, userCity: string) =>
  `${r.name} is in ${r.city}, not your city (${userCity}), so delivery will take very long.`;
