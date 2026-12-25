import "dotenv/config";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db, schema } from "../src/db";
import { CITIES } from "../src/lib/cities";

const dataDir = join(process.cwd(), "data", "twiggy_genie_v1");
const load = <T>(file: string): T => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

type RawRestaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
type RawDish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean; spice_level: number; allergens: string[]; price: number;
  prep_minutes: number; rating: number;
};

const DEMO_PASSWORD = "Twiggy@123"; // public on purpose: listed in the README as test logins
const DEMO_USERS = [
  { email: "veg@twiggy.test", name: "Veg Demo", city: "Bengaluru", address: "MG Road, Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 },
  { email: "jain@twiggy.test", name: "Jain Demo", city: "Mumbai", address: "Marine Drive, Mumbai", diet: "jain", allergens: [], budget: 400 },
  { email: "nonveg@twiggy.test", name: "Non-veg Demo", city: "Chennai", address: "T. Nagar, Chennai", diet: "nonveg", allergens: ["shellfish"], budget: 800 },
] as const;

// Upserts everything by id, so re-running never wipes users, carts or orders.
async function main() {
  const restaurants = load<RawRestaurant[]>("restaurants.json");
  const dishes = load<RawDish[]>("dishes.json");

  await db
    .insert(schema.restaurants)
    .values(
      restaurants.map((r) => ({
        id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
        lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open,
        priceBand: r.price_band,
      })),
    )
    .onConflictDoUpdate({
      target: schema.restaurants.id,
      set: {
        name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`, lat: sql`excluded.lat`, lng: sql`excluded.lng`,
        rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`, priceBand: sql`excluded.price_band`,
      },
    });

  for (let i = 0; i < dishes.length; i += 500) {
    await db
      .insert(schema.dishes)
      .values(
        dishes.slice(i, i + 500).map((d) => ({
          id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type,
          jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens,
          price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
        })),
      )
      .onConflictDoUpdate({
        target: schema.dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`, jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`, allergens: sql`excluded.allergens`,
          price: sql`excluded.price`, prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of DEMO_USERS) {
    const { lat, lng } = CITIES[u.city];
    const profile = {
      name: u.name, city: u.city, address: u.address, lat, lng,
      diet: u.diet, allergens: [...u.allergens], budget: u.budget, passwordHash,
    };
    await db
      .insert(schema.users)
      .values({ email: u.email, ...profile })
      .onConflictDoUpdate({ target: schema.users.email, set: profile });
  }

  const [{ r }] = (await db.execute(sql`select count(*)::int as r from restaurants`)).rows as { r: number }[];
  const [{ d }] = (await db.execute(sql`select count(*)::int as d from dishes`)).rows as { d: number }[];
  console.log(`Seeded: ${r} restaurants, ${d} dishes, ${DEMO_USERS.length} demo users.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
