# Deploying Nook to Vercel

Nook is a standard Next.js app with a Postgres database. These steps deploy it to Vercel with a free-tier Postgres provider.

## 1. Create a Postgres database

Any Postgres 14+ works. On Vercel, the simplest route is the Neon integration (Vercel dashboard → Storage → Create → Neon), which adds `DATABASE_URL` to the project for you. Supabase or any hosted Postgres also works.

Use the **pooled** connection string on serverless hosts (Neon: the host containing `-pooler`). Nook connects with prepared statements disabled, so transaction-mode poolers are supported.

## 2. Import the repository

1. Vercel dashboard → Add New → Project → import the `nook` GitHub repository.
2. Framework preset: **Next.js** (detected automatically).
3. Build settings: leave the defaults.

| Setting | Value |
| --- | --- |
| Install command | `npm install` (default) |
| Build command | `npm run vercel-build` (detected automatically: migrates in production, then builds) |
| Output directory | `.next` (default) |
| Node.js version | 22.x |

## 3. Environment variables

Set these for Production (and Preview if you use preview deployments):

| Name | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection string (pooled on serverless). |
| `AUTH_SECRET` | Yes | Random string, at least 32 characters, used to sign session cookies. Generate with `openssl rand -base64 48`. Changing it signs everyone out. |
| `SMTP_HOST` | For password reset | Mail server, for example `smtp.gmail.com`. |
| `SMTP_USER` | For password reset | Mail account user name. For Gmail, the full address. |
| `SMTP_PASSWORD` | For password reset | Mail account password. For Gmail, an app password, not the account password. |
| `SMTP_PORT` | No | Defaults to `465` (TLS). Other ports, such as `587`, must support STARTTLS. |
| `EMAIL_FROM` | No | Sender, for example `Nook <you@example.com>`. Defaults to `Nook <SMTP_USER>`. Set it when the user name is not an email address. |
| `APP_URL` | Outside Vercel | Public address of the site, used in email links. On Vercel it defaults to the production domain, as long as system environment variables are enabled for the project. |

Everything except password reset works without the email variables. Any SMTP provider can be used. Redeploy after adding or changing variables.

### Sending from a Gmail account

1. Turn on 2-Step Verification for the Google account.
2. Create an app password at <https://myaccount.google.com/apppasswords>.
3. Set `SMTP_HOST` to `smtp.gmail.com`, `SMTP_USER` to the Gmail address and `SMTP_PASSWORD` to the app password.

Emails come from that address, and Gmail limits how many can be sent each day. For more volume, or to send from your own domain, use an email service and verify the domain there.

## 4. Apply database migrations

Run once before the first deploy, and again whenever a release adds a file under `drizzle/`:

```bash
DATABASE_URL="postgres://..." npm run db:migrate
```

Use the direct (non-pooled) connection string for migrations if your provider offers one. Migrations are idempotent; re-running them is safe.

On Vercel this happens automatically: the `vercel-build` script (`scripts/vercel-build.mjs`) applies pending migrations before every **production** build, and fails the build with a clear message if `DATABASE_URL` is missing. Preview builds skip migrations.

## 5. Deploy and verify

1. Deploy.
2. Open `https://<your-domain>/api/health`. It should return `{"status":"ok"}`. A `503` means the database is unreachable or `DATABASE_URL` is wrong.
3. Create an account, write a note, and open the app on a second device to confirm sync.

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request: install, lint, type-check, tests, and a production build, plus a second job with browser tests against a throwaway Postgres. With Vercel's GitHub integration, every push to `main` deploys to production and every pull request gets a preview deployment.

## Known limitations

- **One database per environment.** Preview deployments share whatever `DATABASE_URL` they are given; use a separate database (for example a Neon branch) for previews if you want isolation.
- **Request size.** Vercel functions limit request and response bodies to 4.5 MB. Sync sends about 2 MB and returns about 3 MB at a time, so the only practical limit is a single note over 1,000,000 characters. Such a note stays on the device it was written on, and the sync status says so.
- **Images live in Postgres.** Each account can store up to 50 MB of images, which counts towards the database size of your plan. The limit is `MAX_ACCOUNT_IMAGE_BYTES` in `src/lib/attachments/image.ts`.
- **No email verification.** An account can be created with an address its owner does not control or mistyped, and a mistyped address cannot receive a reset link.
- **Failed reset emails are only logged.** The page gives the same answer either way so it does not reveal which addresses have accounts. Look for "Could not send a password reset email" in the function logs.
- **Rate limiting is per account and per client address.** The client address comes from `x-forwarded-for`, which Vercel sets. Behind a proxy that does not set it, all clients share one address bucket. For heavy abuse, add Vercel Firewall rules as well.
- **Clock-based conflict resolution.** Concurrent edits to the same record resolve by the editing device's clock (last write wins). A device with a badly wrong clock can win or lose conflicts unexpectedly.
- **Service worker in production only.** Offline support is active in production builds, not in `npm run dev`.
