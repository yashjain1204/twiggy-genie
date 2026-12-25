import type { z } from "zod";
import { CITIES } from "@/lib/cities";
import type { profileSchema } from "./validation";

type Profile = z.infer<typeof profileSchema>;

/** Profile -> users-table columns. Location comes from the city centre (see cities.ts). */
export function profileColumns(p: Profile) {
  const { lat, lng } = CITIES[p.city];
  return { name: p.name, address: p.address, city: p.city, lat, lng, diet: p.diet, allergens: p.allergens, budget: p.budget };
}
