import { z } from "zod";
import { ALLERGENS, DIETS } from "@/db/schema";
import { CITY_NAMES, type City } from "@/lib/cities";

const CITY_ALIASES: Record<string, City> = {
  bangalore: "Bengaluru",
  bengaluru: "Bengaluru",
  bombay: "Mumbai",
  mumbai: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
};

/** "bangalore", " BENGALURU " -> "Bengaluru". Unknown cities fail validation. */
export const citySchema = z
  .string()
  .transform((s) => CITY_ALIASES[s.trim().toLowerCase()] ?? s.trim())
  .pipe(z.enum(CITY_NAMES as [City, ...City[]], { message: `city must be one of ${CITY_NAMES.join(", ")}` }));

export const DEFAULT_BUDGET = 500;

// Eval/test callers may send "Peanuts", "tree nut", "nuts" etc. Normalise to
// dataset allergen names. Unknown strings are kept (they simply match no dish).
function normaliseAllergen(raw: string): string[] {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "nut" || s === "nuts") return ["peanut", "tree_nut"];
  const singular = s.replace(/s$/, "");
  const known = (ALLERGENS as readonly string[]).find((a) => a === s || a === singular);
  if (known) return [known];
  if (s === "milk" || s === "lactose") return ["dairy"];
  if (s === "wheat") return ["gluten"];
  if (s === "eggs") return ["egg"];
  if (["prawn", "prawns", "shrimp", "crab", "lobster"].includes(s)) return ["shellfish"];
  return s ? [s] : [];
}

export const allergensSchema = z
  .array(z.string())
  .default([])
  .transform((list) => [...new Set(list.flatMap(normaliseAllergen))]);

export const dietSchema = z
  .string()
  .transform((s) => s.trim().toLowerCase().replace(/[\s_-]+/g, ""))
  .transform((s) => (s === "vegetarian" ? "veg" : s === "nonvegetarian" ? "nonveg" : s))
  .pipe(z.enum(DIETS, { message: `diet must be one of ${DIETS.join(", ")}` }));

const budgetSchema = z.coerce.number().int().min(1).max(100000);

export const profileSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  address: z.string().trim().min(3, "address is required").max(200),
  city: citySchema,
  diet: dietSchema,
  allergens: allergensSchema,
  budget: budgetSchema,
});

export const signupSchema = profileSchema.extend({
  email: z.string().trim().toLowerCase().email("enter a valid email"),
  password: z.string().min(8, "password must be at least 8 characters").max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

export const evalProfileSchema = z.object({
  diet: dietSchema,
  allergens: allergensSchema,
  city: citySchema,
  budget: budgetSchema.optional().default(DEFAULT_BUDGET),
});

/** First zod issue as a readable sentence for API error responses. */
export function firstError(err: z.ZodError): string {
  const issue = err.issues[0];
  const field = issue.path.join(".");
  return field ? `${field}: ${issue.message}` : issue.message;
}
