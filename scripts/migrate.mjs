// Applies the SQL migrations in ./drizzle to the database in DATABASE_URL.
// Usage: DATABASE_URL=postgres://... npm run db:migrate
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Without it, `npm run dev` uses an embedded database and needs no migration step.");
  process.exit(1);
}

const client = postgres(url, {
  max: 1,
  prepare: false,
  // Postgres notes on every run that the migrations table already exists, which looks like an error in build logs.
  onnotice: (notice) => {
    if (notice.severity !== "NOTICE") console.warn(notice.message);
  },
});
try {
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  console.log("Migrations applied.");
} finally {
  await client.end();
}
