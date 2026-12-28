<p align="center">
  <img src="public/icon-192.png" width="72" height="72" alt="" />
</p>

<h1 align="center">Nook</h1>

<p align="center">A personal knowledge and learning workspace.<br/>Notes, notebooks, search, flashcards and spaced repetition, all working offline.</p>

---

Nook brings your notes, saved resources and study cards into one calm place, and helps you remember what you learn. Write in Markdown, organise notes into nested notebooks and tags, find anything with full-text search, turn notes into flashcards with one line of syntax, and review them on a spaced-repetition schedule. Install it as an app and it keeps working without a connection, syncing when you are back online.

## Features

- **Accounts**: email and password registration, secure HTTP-only session cookies, sign out on all devices, and password reset by email.
- **Markdown notes**: write, split or preview modes; toolbar and shortcuts; GitHub-flavoured Markdown (tables, task lists you can tick straight from the preview); list continuation; autosave.
- **Images**: add them from the toolbar, by pasting or by dropping; they work offline, sync between devices and come along in backups and exports.
- **Version history**: earlier texts of a note are kept as you edit, on every device and offline; see what changed since and restore any of them.
- **Organisation**: nested notebooks (folders) you can reorder and nest by drag and drop or from the keyboard, notes you can drag into a notebook, coloured tags, pinning, sorting by last edit, creation date or title, archive, trash with undo.
- **Linked notes**: `[[Note title]]` links between notes, with a "Linked from" backlinks list.
- **Bulk actions**: select several notes to move, tag, pin, archive, trash or restore them together, with undo.
- **Full-text search**: across notes, saved links and cards, with prefix matching, typo tolerance, highlighted snippets and notebook, tag and type filters. A command palette (Ctrl/⌘+K) searches from anywhere.
- **Flashcards**: decks and cards with Markdown on both sides. Write `Question :: Answer` or `Q:` / `A:` lines in a note and generate cards from it; duplicates are skipped, and the note then links to a review of just its cards. Cloze deletions (`The {{c1::answer}} is hidden`) make one card per number, from a note or the deck's card dialog.
- **Spaced repetition**: an SM-2-family scheduler with learning and relearning steps, ease adjustments, overdue credit and daily limits. Each deck can set its own daily limits and learning steps. Keyboard-driven review sessions where a card can be skipped until tomorrow or suspended, with undo.
- **Progress**: due counts, streaks, retention, a 30-day review history, a 7-day forecast, a heatmap of the past year, and retention for each deck, by week on the deck's page.
- **Bookmarks**: save links with notes and tags, and keep a reading list. With Nook installed, save a link straight from the share menu of another app (Android and desktop Chrome or Edge; not iPhone, iPad or Firefox).
- **Offline PWA**: installable; every screen reads from the on-device database, and changes sync in the background. Edits to the same note on two devices are merged.
- **Import, export and backup**: import Markdown files, a folder (an Obsidian vault, for example) or a zip, with folders becoming notebooks and front matter titles, tags and dates kept, and the images notes show stored with them; full JSON backup and restore (merge, never overwriting newer edits); and Markdown export of all notes as a zip of notebook folders.
- **Keyboard shortcuts**: press `?` anywhere (or pick "Keyboard shortcuts" in the command palette) for a reference sheet of every shortcut, with ⌘ or Ctrl shown to match your platform.
- **Responsive**: desktop three-pane notes workspace, mobile bottom navigation, light and dark themes.

## Quick start

Requirements: Node.js 22 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000 and create an account. No database setup is needed for development: without `DATABASE_URL`, Nook runs an embedded Postgres (PGlite) stored in `.data/` and applies migrations automatically.

To develop against a real Postgres instead, copy `.env.example` to `.env.local`, set `DATABASE_URL`, and run `npm run db:migrate`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run test:e2e` | Browser tests against a production build (Playwright, see below) |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript, no emit |
| `npm run db:generate` | Generate a SQL migration after changing `src/server/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to the database in `DATABASE_URL` |

### Browser tests

`npm run test:e2e` applies the migrations, builds the app, serves it on port 3100 and drives it in Chromium. It needs an empty Postgres database, and the browser once:

```bash
npx playwright install chromium
docker run -d --name nook-e2e -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=nook_e2e postgres:17
npm run test:e2e
```

Set `E2E_DATABASE_URL` to use another database. The tests create accounts in it, and they never read `DATABASE_URL`.

## Tech stack and why

| Choice | Why |
| --- | --- |
| **Next.js 16 (App Router) + React 19 + TypeScript** | One codebase for the UI and the small API; first-class Vercel deployment; every app screen prerenders to a static shell that a service worker can cache for offline use. |
| **IndexedDB via Dexie (local-first)** | The browser database is the source the UI reads from, so every feature works offline and feels instant. Live queries re-render screens when data changes, including changes arriving from sync. |
| **Postgres + Drizzle ORM** | A relational model with typed queries and plain SQL migrations. Works with any Postgres host (Neon, Supabase, RDS). PGlite gives zero-setup local development and fast, real-SQL tests. |
| **Custom sync protocol** | Small and auditable: soft deletes, last-write-wins on `updatedAt` with three-way merging for notes, a global change sequence for incremental pulls, and per-user advisory locks. See [docs/architecture.md](docs/architecture.md). |
| **MiniSearch** | Full-text search in the browser over the local data, so search works offline with prefix and fuzzy matching. |
| **jose + bcryptjs** | Signed, stateless session cookies with server-side revocation, and portable password hashing without native modules. |
| **Tailwind CSS 4** | Design tokens as CSS variables with light and dark themes. |
| **Vitest + fake-indexeddb** | Tests the scheduler, search, backup, domain actions, and end-to-end sync between two simulated devices and a real Postgres engine. |
| **Playwright** | Drives a production build in Chromium for what those cannot reach: whole journeys, the service worker offline, and two signed-in browsers at once. |

## Project structure

```
src/
  app/                 Routes: landing, auth, /app/* screens, /api/* endpoints
  components/          UI: app shell, notes workspace, study, screens, primitives
  lib/
    model.ts           Shared domain types
    srs/               Spaced-repetition scheduler, study queue and statistics
    sync/              Sync protocol schemas, client engine, merge rules
    local/             IndexedDB schema and write helpers (outbox)
    search/            Full-text index
    cards/             Flashcard extraction from notes
    backup/            Backup, restore and Markdown export
    import/            Markdown import (files, folders, zips)
    attachments/       Images: formats, on-device storage, upload and download
    actions.ts         Domain operations used by the UI
  server/
    db/                Drizzle schema and connection
    auth/              Sessions and accounts
    sync.ts            Server side of sync
    attachments.ts     Server side of image storage
    email/             Outgoing email (password reset)
drizzle/               SQL migrations
e2e/                   Browser tests
scripts/               Migrations and the Vercel build
public/                PWA manifest, icons, service worker
docs/                  Architecture and deployment guides
```

## Deployment

Nook is ready to deploy to Vercel with a Postgres database. See [docs/deployment.md](docs/deployment.md) for step-by-step instructions, the required environment variables, and known limitations.

## Documentation

- [Architecture](docs/architecture.md): data model, sync protocol, offline strategy, search and scheduling.
- [Deployment](docs/deployment.md): Vercel setup, environment variables, migrations.
- [Roadmap](ROADMAP.md) and [Changelog](CHANGELOG.md).

## Licence

Nook is released under the [MIT License](LICENSE).
