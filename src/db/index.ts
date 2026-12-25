import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// HTTP driver: one round trip per query, no connection pool to manage on
// serverless. Single-use confirmation ids rely on one atomic UPDATE, so we
// don't need interactive transactions.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

export const db = drizzle(neon(url), { schema });
export { schema };
