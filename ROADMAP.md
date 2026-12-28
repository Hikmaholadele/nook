# Roadmap

Milestones 1 to 3 make up version 1.0: a polished, usable personal knowledge and learning workspace. What is planned next is listed at the end; smaller ideas are in the [backlog](BACKLOG.md).

## Milestone 1: Foundation (done)

- [x] Accounts with secure sessions and sign-out everywhere
- [x] Local-first data layer (IndexedDB) with background sync to Postgres
- [x] Markdown notes, nested notebooks, tags, pinning, archive, trash
- [x] Full-text search with filters and a command palette
- [x] Flashcards, decks, note-to-card extraction
- [x] Spaced-repetition scheduler, review sessions, statistics
- [x] Bookmarks and reading list
- [x] Offline PWA (service worker, manifest, install)
- [x] JSON backup/restore and Markdown export
- [x] CI with lint, type-check, tests and production build; Vercel deployment guide

## Milestone 2: Polish (done)

- [x] Click-to-toggle task-list checkboxes in note preview
- [x] Drag and drop to reorder and move notebooks and notes
- [x] Image attachments in notes (stored as blobs, synced)
- [x] Cloze deletion cards (`{{c1::hidden}}`)
- [x] Per-deck study limits and custom learning steps
- [x] Import Markdown files and folders
- [x] Keyboard shortcut reference sheet
- [x] Accessibility audit (automated checks of every screen, keyboard use, focus management)

## Milestone 3: Depth (done)

- [x] Field-level merge for concurrent edits to the same note
- [x] Note version history
- [x] Password reset by email
- [x] Rate limiting for authentication endpoints
- [x] Study heatmap and per-deck retention charts
- [x] Share target for saving bookmarks from other apps
- [x] End-to-end tests with Playwright in CI

## After 1.0

- [ ] Email verification
- [ ] Accessibility pass with real screen readers (NVDA, VoiceOver)
- [ ] Browser tests in Firefox and Safari (WebKit)
- [ ] Account page: change name, email address and password, and delete the account
