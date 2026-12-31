# Architecture

Nook is a local-first web app. The browser holds a full copy of the user's data in IndexedDB; every screen reads and writes that copy. A background sync exchanges changes with a Postgres database through a single API endpoint. The server is the meeting point between devices, not something the UI waits on.

```
 Browser (per device)                                   Server (Next.js on Vercel)
 ┌───────────────────────────────┐                     ┌──────────────────────────────┐
 │ React screens                 │                     │ /api/auth/*  sessions        │
 │   │ live queries              │                     │ /api/sync    push + pull ────┼──► Postgres
 │   ▼                           │   POST /api/sync    │                              │
 │ IndexedDB (Dexie)  ◄──────────┼──── JSON ──────────►│ zod validation, LWW upsert,  │
 │   records + outbox + cursor   │                     │ per-user advisory lock       │
 │ MiniSearch index (memory)     │                     └──────────────────────────────┘
 │ Service worker (app shell)    │
 └───────────────────────────────┘
```

## Data model

All synced records share bookkeeping fields: a client-generated UUID `id`, `createdAt`, `updatedAt` and a nullable `deletedAt` (epoch milliseconds).

| Collection | Purpose | Relationships |
| --- | --- | --- |
| `notebooks` | Folders for notes | `parentId` → notebook (nesting) |
| `notes` | Markdown notes | `notebookId` → notebook |
| `tags` | Labels with a colour | |
| `noteTags` | Note–tag links, id `noteId:tagId` | many-to-many |
| `decks` | Groups of cards | |
| `cards` | Flashcards plus their scheduling state | `deckId` → deck, `noteId` → source note |
| `reviewLogs` | One row per answer, append-only | `cardId` → card |
| `bookmarks` | Saved links | `notebookId` → notebook |
| `attachments` | Image details (name, type, size, dimensions) | referred to from Markdown as `attachment:<id>` |
| `noteVersions` | Earlier texts of notes | `noteId` → note |

Cloze cards are stored as ordinary front/back cards: `src/lib/cards/cloze.ts` expands `{{cN::answer}}` text into one card per cloze number when the cards are created, so review, search, sync and backup need no special cases. Editing one generated card does not change its siblings.

JSON backups (`src/lib/backup/backup.ts`) hold every record, deleted ones included, and the image files. Restoring merges them in one transaction: a record is written only if it is missing or newer than the one on the device. Restored records keep their `updatedAt`, unlike any other local write, so the server applies the same rule when they sync. Records are checked one at a time; damaged ones are left out and counted.

Markdown import (`src/lib/import/markdown.ts`) runs entirely in the browser: picked files and zips are parsed into notes, folder paths are resolved to notebooks (creating missing ones), and the new notebooks, tags, notes and tag links are written with `save()` in that order, so they sync like any other edit. Zip entries are filtered from the zip directory before they are inflated, with per-note (1 MB) and per-import (5,000 notes, 100 MB) limits.

Images that notes refer to by path (`src/lib/import/images.ts`) become attachments, and the path in the text becomes `attachment:<id>`. Code blocks and web addresses are left alone. A path is looked up next to the note, then in each folder above it; a bare name or an Obsidian embed may also match a file elsewhere, but only if exactly one fits. Only images in use are read, one at a time from a folder and in a second pass from a zip. An image with the same bytes as one on the device reuses that attachment, which also keeps the text of a repeated import identical, so its notes are recognised as duplicates.

Notebook order is the `sortOrder` number among siblings (ties broken by name). Moves are planned by pure functions in `src/lib/notebook-move.ts`: a moved notebook normally gets a `sortOrder` halfway between its new neighbours, so one record changes and syncs; only when neighbours share a value (after an import, for example) or the gap is too small are the siblings renumbered, and then only records whose value changes are written. The same planner backs drag and drop and the Alt+arrow keyboard moves, and refuses moves into a notebook's own sub-notebooks. Drags use native HTML drag events with private data types (`src/components/notes/drag.ts`), so targets can tell notes from notebooks before the drop and dropping on a text field inserts nothing. Which notebooks are open in the sidebar is view state: their ids are kept in the local `meta` table (`src/components/notes/use-open-notebooks.ts`), so it is per account and device, does not sync, and is shared by the sidebar and its pop-up version on small screens.

The order of the notes list is a pure function, `sortNotes()` in `src/lib/note-sort.ts`. The choice is kept with the other device settings in local storage and does not sync.

Bulk changes to notes live in `src/lib/note-bulk.ts`. Each one runs in a single transaction, writes only the notes whose value changes (so nothing else is queued for sync) and returns an `undo` that restores just the field it changed on the current record, keeping edits made in between. Undo never brings back a note whose trash was emptied. The selection itself is view state: `src/lib/selection.ts` has the click and range rules, and `useSelection` ties a selection to the list it was started in. Notes in the trash keep their tag links; emptying the trash removes them.

On the server every synced table has the primary key `(user_id, id)`, so ids are scoped per account and one user can never collide with or overwrite another's rows. Relationships are indexed but not enforced with foreign keys: records are created offline and can arrive in any order, and deletes are soft. The app resolves dangling references (a note whose notebook was deleted shows as Unfiled, and a notebook whose parent was deleted shows at the top level, see `asTree()` in `src/lib/notebook-move.ts`; a deleted deck that still has cards, added or studied on another device, stays listed, see `listDecks()` in `src/lib/actions.ts`), and deleting a notebook moves its notes to Unfiled rather than deleting them.

## Sync protocol

One endpoint, `POST /api/sync`, takes `{ cursor, changes, noteBases }` and returns `{ cursor, changes, more }`.

**Client side** (`src/lib/sync/client.ts`)

1. Every local write goes through `save()`, which updates the record and adds `collection:id` to an **outbox** in the same IndexedDB transaction, so a change can never be lost between the two.
2. A sync sends the outbox records (batched under ~2 MB) together with the last **cursor**. Records that fail the schema the server uses, such as a note over 1,000,000 characters, stay in the outbox and are reported in the sync status, so they do not hold up the rest.
3. When the response arrives, outbox entries are cleared only for records that did not change again while the request was in flight.
4. Incoming records are applied unless the device has an unsent edit that is newer. Notes with unsent edits are merged instead (see below).
5. The loop repeats while the server reports `more` or the outbox still has entries.

Sync runs at startup, 1.5 s after local edits, when the browser comes back online, when the tab becomes visible, and every minute.

**Server side** (`src/server/sync.ts`)

1. Validates the body with zod; unknown fields (such as a forged `userId`) are stripped, and so are NUL characters in text, which Postgres cannot store.
2. Takes a per-user transaction-scoped advisory lock, so one user's syncs are serialised and a pull can never skip a sequence number that commits later.
3. Upserts each pushed record only if `excluded.updated_at > stored.updated_at` (last write wins). Every successful write takes a new value from the global `sync_seq` sequence.
4. Refuses a pushed note whose edits started from a version that is no longer the stored one.
5. Returns the stored winner for any pushed record that lost or was refused, so the device converges.
6. Returns rows with `seq > cursor`, oldest first across all collections, and a new cursor. A response holds at most 500 rows per collection and about 3 MB, because serverless hosts limit its size (4.5 MB on Vercel). When a pull is truncated the cursor stops at the last row sent, so paging never skips data.

**Conflicts**: last write wins per record, by `updatedAt`. Local writes always increase `updatedAt` past the previous value. A delete is an update with `deletedAt` set, so it follows the same rule, and an edit made after a delete restores the record. This is predictable and sufficient for most of a single person's data across devices. Notes, where losing an edit hurts most, are merged.

**Merging notes**: the outbox entry of an edited note keeps its `base`, the server version the unsent edits started from, and each push names that version in `noteBases`. If the stored note has changed since, the server refuses the push and returns its version. The device then has all three versions and merges them (`src/lib/sync/note-merge.ts`), in the same transaction that stores the result with the server's version as its new base, and pushes again.

- A field only one side changed takes that change; if both changed it, the later edit wins.
- Text is merged line by line (`src/lib/sync/text-merge.ts`). Neighbouring lines do not conflict, and lines both sides added at the same place are both kept. If both changed the same lines differently, the later text stays and the earlier one becomes a new note titled "… (conflict copy)" in the same notebook, without the original's tags.
- A note deleted on one device and written in afterwards on another comes back. One emptied from the trash stays empty unless it was edited later.
- The outbox also remembers which versions were sent, so a device whose reply got lost recognises its own edit when the server returns it.
- The editor saves through `saveNoteText()`, which merges in the same way when the stored note changed since the editor last read it, so an open editor cannot write older text back. It saves shortly after typing pauses, and at once when the note is closed or the page is hidden or closing. A closing page can be gone before IndexedDB has written anything, and a write can fail on a full device, so in both cases the text also goes into local storage (`src/lib/drafts.ts`) with the text it started from, until it is saved. Opening the app saves what is left there with the same merge, and opening a note whose text is still there shows it and tries again. Signing out removes it.

Clients that send no `noteBases` (an app shell cached before this existed) get plain last write wins.

The protocol is covered by integration tests that run two simulated browsers (fake IndexedDB) against the real server logic on PGlite: offline edits, concurrent edits, merges and conflict copies, lost replies, newer-unsent edits, deletes, idempotency and paging.

## Version history

Earlier texts of a note are `noteVersions` records (`src/lib/note-versions.ts`). They sync, back up and work offline like everything else, and are never edited, so they need no merging.

- **Keeping**: `saveNoteText()`, the one way text gets into an existing note, passes the text it is about to replace to `keepVersion()` in the same transaction. That text is kept if the note's last version is at least ten minutes old, or if the edit removes 200 characters or more at once. A new note starts its first ten minutes when it is created.
- **Limits**: 50 versions and 2 million characters per note. Past either, the version closest in time to the one before it is dropped, so a long history thins out instead of losing its beginning.
- **Restoring** writes the old text as a new edit, after putting the current text into the history whatever its age.
- **Deleting** clears the text and leaves a tombstone. Emptying the trash deletes the history of every emptied note, including versions that arrived from another device later.

## Images

An image has two parts: an `attachments` record, which syncs like any other, and its bytes, which never change once stored under an id. Keeping the bytes out of `/api/sync` keeps pulls small and within the request and response limits of serverless hosts.

- **Adding** (`src/lib/attachments/image.ts`): the format is detected from the file's first bytes, never its name. SVG is refused because it can carry scripts. Images over 1 MB or 2,000 pixels are scaled down and re-encoded in the browser; GIFs are kept as they are so animations survive.
- **On the device**: bytes live in the IndexedDB table `files`, written in the same transaction as the record, with an `uploaded` flag. Notes refer to an image with ordinary Markdown, `![alt](attachment:<id>)`, and the preview shows it from the local copy.
- **Transfer** (`src/lib/attachments/transfer.ts`): after each record sync the device uploads files the server lacks (`PUT /api/attachments/<id>`) and downloads files it lacks (`GET`). A record can reach another device before its file; the preview says so and the next sync fetches it. A refused upload (storage full, for example) stays queued and is reported in Settings without holding up notes.
- **On the server** (`src/server/attachments.ts`): bytes are stored in the Postgres table `attachment_files`, keyed by account and id, so no extra storage service is needed. Uploads take the same per-user lock as sync to enforce the 50 MB account limit.
- **Deleting**: images are removed when no note (including trash), earlier version of a note or card refers to them, either when the trash is emptied or from Settings. Outside the notes being emptied, images younger than a day are kept, because the edit that uses them may not have synced yet. The record's tombstone frees the file on the server and on other devices, and stops a late upload from bringing it back.

## Offline strategy

- All `/app/*` screens are prerendered as static shells and render their content from IndexedDB in the browser.
- `public/sw.js` precaches the app shell pages and the build assets they reference, serves navigations network-first with a cache fallback, and serves content-hashed `/_next/static` assets cache-first. API calls are never cached.
- When a page of the app needs signing in first, its address travels along as `/login?next=…` and is opened afterwards. `returnPath()` in `src/lib/links.ts` accepts only addresses under `/app`, so a crafted link cannot send people to another site.
- Links shared from other apps (`share_target` in the manifest) open the Saved screen with `?url=`, `?text=` and `?title=`, which `src/lib/share.ts` turns into the fields of the form. Nothing is saved until the form is submitted.
- The signed-in user is cached in `localStorage`, so the app opens offline; the server remains the authority whenever it is reachable.
- Each account has its own IndexedDB database (`nook-<userId>`). Signing out deletes the device copy after a final sync, and warns first if changes have not uploaded.
- All tabs of a browser share one session, so a tab follows when another one signs out or signs in to a different account (`onAccountChange()` in `src/lib/auth-client.ts`). The server does not rely on that: sync and image requests name the account they are for in the `x-nook-account` header, and are refused if the session belongs to another one. The header is optional, for app shells cached before it existed.

## Screens keep their state

With Cache Components on, Next.js hides a screen when you leave it instead of unmounting it, and shows the same instance, state included, on return. The URL's query does not create a new instance either. So a screen that reads `?id=` or `?new=1` must notice when the value changes rather than only read it once, and state that belongs to one visit (a review session) is reset in an effect's cleanup, which runs when the screen is hidden. `src/components/screens/revisit.dom.test.tsx` visits each such screen twice.

## Search

`src/lib/search/index.ts` wraps MiniSearch. The index is built in memory from the local database and kept in step incrementally (only changed documents are prepared and indexed again, which keeps saving fast in large accounts). Titles are boosted over body text, queries match by prefix and tolerate typos in words longer than four letters, and all words must match before falling back to any-word matching. Filters by type, notebook and tag are applied on indexed metadata. Because the index is local, search works offline and never sends note contents to the server.

## Spaced repetition

`src/lib/srs/scheduler.ts` is a pure function `schedule(state, rating, now)`:

- New cards go through learning steps (1 and 10 minutes by default) before graduating to a 1-day interval, or 4 days with Easy.
- Review intervals grow by the card's ease factor (starting at 2.5). Hard lowers ease by 0.15 and grows the interval by 1.2×; Easy raises ease by 0.15 and adds a 1.3× bonus; Again is a lapse that lowers ease by 0.2, halves the interval, and sends the card through relearning.
- Reviewing late credits part of the extra time the card was remembered.
- Intervals are kept strictly ordered (Hard < Good < Easy) and capped at 100 years; ease never drops below 1.3.

`src/lib/srs/queue.ts` builds the daily queue (learning, then most-overdue reviews, then new cards), applies daily limits minus what was already studied today, and computes statistics (streak, retention, history, forecast) in the user's local time zone.

Reviewing one note's cards (`/app/study/review?note=<id>`) uses `noteQueue()`: the same order and due dates, but no daily limits, because the person chose the cards. The answers are logged as usual, so they count towards the limits of the other queues.

Skipping a card (`skipCard()`) sets its due date to the start of the next local day and changes nothing else, so no extra field is needed and the skip syncs. The queue therefore leaves out new cards that are not due yet. An overdue card that is skipped loses the credit the scheduler gives for remembering it late.

`src/lib/srs/insights.ts` computes the charts that look further back, from the same `reviewLogs`: reviews per day for the past year, and retention per deck and per week. A log only names its card, so the deck comes from the card, including deleted cards, whose answers still belong to the deck's history. The heatmap's shades are equal steps up to the 90th percentile of the days with reviews, so one very long day does not wash out the others. Retention counts answers to cards in the review state (`testsMemory()` in `queue.ts`), everywhere it is shown.

`src/lib/srs/deck-options.ts` layers per-deck study options over these defaults. A deck can set its own new-card and review limits and its own learning and relearning steps (stored on the deck record, so they sync like any other change; `null` means "use the default"). Studying one deck applies that deck's limits. Studying all decks applies each deck's limits and caps the total with the global limits from Settings. Every card is scheduled with its own deck's steps, also in an all-decks session.

## Keyboard shortcuts

`src/lib/shortcuts.ts` defines every shortcut once: its scope (anywhere, note editor, notebook list, selecting notes, review session, forms), description and key combinations. The key handlers in the app shell, note editor, review screen and Ctrl/⌘+Enter forms resolve keyboard events through small pure functions in that module (`globalShortcut`, `editorShortcut`, `notebookShortcut`, `selectionShortcut`, `reviewShortcut`, `matchesShortcut`), and the reference sheet (`src/components/shortcut-sheet.tsx`, opened with `?` or from the command palette) renders the same definitions. Tests check that every listed combination triggers its action, so the sheet cannot drift from the handlers. Page-level shortcuts ignore keys typed into text fields and keys pressed inside an open dialog.

## Security notes

- Passwords are hashed with bcrypt (cost 12); unknown emails take the same time as wrong passwords.
- Sessions are HS256-signed JWTs in an HTTP-only, `SameSite=Lax`, `Secure` (in production) cookie. Each user has a session version; "Sign out of all devices" bumps it and invalidates every existing session. JavaScript cannot remove the cookie, so signing out offline is remembered in local storage and sent before anything else once the server can be reached (`finishSignOut` in `src/lib/auth-client.ts`); until then the app treats the browser as signed out.
- Sign-in and registration are rate limited with fixed-window counters stored in Postgres (table `auth_rate_limits`), so limits hold across serverless instances: 10 sign-in attempts per account and 50 per client address every 15 minutes, and 10 new accounts per address per hour. A successful sign-in resets the account's counter. Refused requests get `429` with a `Retry-After` header.
- Password reset links carry a one-hour token signed with a key derived from `AUTH_SECRET` and the account's current password hash, so changing the password invalidates every earlier link and nothing is stored (`src/server/auth/password-reset.ts`). The token sits in the URL fragment, which browsers do not send to servers. The request endpoint answers the same way, and before looking the account up, whether or not it exists. The link's host comes from configuration, never from the request. Limits: 3 reset emails per account and 20 per client address every hour, and 20 submitted links per address every 15 minutes. A reset bumps the session version.
- State-changing endpoints require a JSON content type and a same-origin `Origin` header.
- Uploaded images are only served to the account that owns them, with the type detected from their content, `nosniff`, and a sandboxing `Content-Security-Policy`.
- Note Markdown is rendered without raw HTML, and external links open with `rel="noopener noreferrer nofollow"`. Bookmarks only link out for `http(s)` URLs.
- Standard security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) are set in `next.config.ts`.

## Dialogs

Every dialog except the command palette uses the `Modal` component in `src/components/ui.tsx`, built on the native `<dialog>` element opened with `showModal()`, so the browser handles the focus trap, Escape and the inert background. The dialog is named by its title. Because the content mounts before the dialog is shown, React's `autoFocus` has no effect inside it; mark the element that should receive focus on open with `data-autofocus` instead (the first field of a form, or the safe choice in a confirmation). Without one, the Close button gets focus. On close, focus returns to the element that opened the dialog when it is still on the page and enabled.

Buttons and forms start a change to the local database without waiting for it. If the device refuses it (no space left, for example), the unhandled rejection reaches `StorageErrors` (`src/components/storage-errors.tsx`), which says so in a toast, or inside the open `Modal`, because a dialog covers the toasts. For this to work, close a dialog, clear a field or show a success message only after the change has been awaited. Where a failure needs its own handling, as in the note editor and the review screen, catch it there.

When an action removes the control that was used, focus has to be moved on purpose, or a screen reader starts again at the top of the page. Lists whose items can be deleted or filtered away use `useListFocus` (`src/components/use-list-focus.ts`), which moves focus to the item that took the old one's place. The review screen moves it to the answer, then to the next question.

`e2e/accessibility.spec.ts` checks every screen and dialog in both themes with axe, against the WCAG 2.2 A and AA rules. Add new screens and dialogs there. Automated rules find only part of the problems, so anything that opens, closes or removes a control also gets a test in `e2e/keyboard.spec.ts`.
