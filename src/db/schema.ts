import {
  pgTable,
  text,
  integer,
  real,
  boolean,
  timestamp,
  jsonb,
  serial,
  uuid,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export const ALLERGENS = ["gluten", "tree_nut", "peanut", "soy", "dairy", "egg", "shellfish"] as const;

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // null for users created by /api/eval/token
  name: text("name").notNull().default(""),
  address: text("address").notNull().default(""),
  city: text("city").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  diet: text("diet", { enum: DIETS }).notNull(),
  allergens: text("allergens").array().notNull().default([]),
  budget: integer("budget").notNull().default(500),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // R001..R120, kept from the dataset
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // UNTRUSTED: may contain prompt injections
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(), // "HH:MM-HH:MM", may cross midnight
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // D0001..D3000, kept from the dataset
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: text("veg_type", { enum: VEG_TYPES }).notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default([]),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId)],
);

// One active cart per user; a cart holds dishes from a single restaurant.
export const carts = pgTable("carts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [uniqueIndex("cart_items_user_dish_idx").on(t.userId, t.dishId)],
);

// Issued by preview_order. place_order must present one that is valid, unused,
// unexpired, owned by the caller, and whose cart_hash still matches the cart.
export const orderPreviews = pgTable(
  "order_previews",
  {
    confirmationId: text("confirmation_id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    subtotal: integer("subtotal").notNull(),
    total: integer("total").notNull(),
    requiresHighValueAck: boolean("requires_high_value_ack").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_previews_user_idx").on(t.userId)],
);

export type OrderItem = { dishId: string; name: string; price: number; quantity: number; prepMinutes: number };

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(), // ORD-xxxxxx
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    items: jsonb("items").$type<OrderItem[]>().notNull(), // snapshot at order time
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull(),
    total: integer("total").notNull(),
    address: text("address").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    confirmationId: text("confirmation_id").notNull().unique(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [index("orders_user_idx").on(t.userId)],
);

// Fixed-window request counters, kept in Postgres because serverless
// instances don't share memory.
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(), // e.g. "eval-token:1.2.3.4"
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
});

export type User = typeof users.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Order = typeof orders.$inferSelect;
