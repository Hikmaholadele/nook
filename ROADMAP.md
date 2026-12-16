# Roadmap

Nook's goal for December 2026 is a polished, usable personal knowledge and learning workspace.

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

## Milestone 2: Polish (in progress)

- [ ] Click-to-toggle task-list checkboxes in note preview
- [ ] Drag and drop to reorder and move notebooks and notes
- [ ] Image attachments in notes (stored as blobs, synced)
- [ ] Cloze deletion cards (`{{c1::hidden}}`)
- [ ] Per-deck study limits and custom learning steps
- [ ] Import Markdown files and folders
- [ ] Keyboard shortcut reference sheet
- [ ] Accessibility audit (screen reader pass, focus management in dialogs)

## Milestone 3: Depth

- [ ] Field-level merge for concurrent edits to the same note
- [ ] Note version history
- [ ] Email verification and password reset
- [x] Rate limiting for authentication endpoints
- [ ] Study heatmap and per-deck retention charts
- [ ] Browser extension or share target for saving bookmarks
- [ ] End-to-end tests with Playwright in CI
