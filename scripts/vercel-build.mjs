// Build entry point for Vercel.
// Production deployments apply pending database migrations before building,
// so the schema is always in step with the code being released. Preview and
// local builds skip migrations.
import { execSync } from "node:child_process";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });

if (process.env.VERCEL_ENV === "production") {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set for Production. Add it in the Vercel project settings.");
    process.exit(1);
  }
  run("node scripts/migrate.mjs");
} else {
  console.log(`Skipping migrations (VERCEL_ENV=${process.env.VERCEL_ENV ?? "unset"}).`);
}

run("next build");
