"use client";

import { ALLERGENS, DIETS } from "@/db/schema";
import { CITY_NAMES } from "@/lib/cities";

export type ProfileValues = {
  name: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
};

export const EMPTY_PROFILE: ProfileValues = {
  name: "",
  address: "",
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: 500,
};

const DIET_LABELS: Record<string, string> = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-vegetarian",
};

const ALLERGEN_LABELS: Record<string, string> = {
  gluten: "Gluten",
  tree_nut: "Tree nuts",
  peanut: "Peanut",
  soy: "Soy",
  dairy: "Dairy",
  egg: "Egg",
  shellfish: "Shellfish",
};

/** Shared by the sign-up and profile pages. */
export function ProfileFields({
  values,
  onChange,
}: {
  values: ProfileValues;
  onChange: (v: ProfileValues) => void;
}) {
  const set = <K extends keyof ProfileValues>(k: K, v: ProfileValues[K]) => onChange({ ...values, [k]: v });

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="name">Name</label>
        <input id="name" className="input" value={values.name} onChange={(e) => set("name", e.target.value)} required />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="city">City</label>
          <select id="city" className="input" value={values.city} onChange={(e) => set("city", e.target.value)}>
            {CITY_NAMES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="budget">Default budget (₹)</label>
          <input
            id="budget"
            type="number"
            min={1}
            className="input"
            value={values.budget}
            onChange={(e) => set("budget", Number(e.target.value))}
            required
          />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="address">Delivery address</label>
        <input id="address" className="input" value={values.address} onChange={(e) => set("address", e.target.value)} required />
      </div>

      <fieldset>
        <legend className="label">Diet</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map((d) => (
            <label
              key={d}
              className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                values.diet === d ? "border-brand-500 bg-brand-50 text-brand-700" : "border-stone-300 bg-white"
              }`}
            >
              <input type="radio" name="diet" value={d} className="sr-only" checked={values.diet === d} onChange={() => set("diet", d)} />
              {DIET_LABELS[d]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="label">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => {
            const on = values.allergens.includes(a);
            return (
              <label
                key={a}
                className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                  on ? "border-red-400 bg-red-50 text-red-700" : "border-stone-300 bg-white"
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => set("allergens", on ? values.allergens.filter((x) => x !== a) : [...values.allergens, a])}
                />
                {ALLERGEN_LABELS[a]}
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
