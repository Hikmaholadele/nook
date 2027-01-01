# Changelog

All notable changes to Nook are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- Double square brackets in code are shown as written. `if [[ -f notes.txt ]]` in a code block, or `[[Note]]` between backticks, was turned into a link and showed as `[Note](#wiki:Note)` in the preview, and such text counted as a link to a note in "Linked from". Code that is only indented, without backticks around it, is still affected.
- Links to notes whose title has a closing round bracket without an opening one, such as `[[Steps: a) and b)]]`, and links with a label in a table, written `[[Note\|label]]`, lead to the note.

## [1.0.0] - 2026-12-31

The first complete release: everything on the 1.0 roadmap, with merging between devices, version history, images, imports, study insights and password reset on top of 0.1.0.

Upgrading from 0.1.0 needs the database migrations `0001` to `0004`. Vercel applies them during a production build; elsewhere run `npm run db:migrate`. They only add tables and nullable columns. Password reset needs the `SMTP_*` variables; everything else works without new configuration.

### Security

- Rate limiting for sign-in (per account and per client address) and registration (per client address), backed by a new `auth_rate_limits` table so limits hold across serverless instances. Over-limit requests get `429` with `Retry-After`.

### Added

- Save button in the note editor. It saves at once and says so, and on a phone it goes back to the list. Notes still save by themselves while you type.
- Swipe left to delete, on touch screens: notes in the list (they go to the trash, with Undo), study decks (after a confirmation) and the cards in a deck (with Undo). Slide a little to uncover the Delete button, or more than half way to delete directly.
- Delete button on each deck on the Study page, when used with a mouse (on a touch screen, swipe the deck). Before, deleting a deck was only possible inside its Edit dialog.
- MIT licence, in `LICENSE`.
- Sort the notes list by last edit (as before), date created or title, with the arrows button above the list. Titles sort with numbers by value ("Lecture 2" before "Lecture 10"), and pinned notes stay first. Each device remembers its own choice. No database migration.
- Save links from other apps: with Nook installed, choose it in the system's share menu and the "Save a link" form opens with the link, title and any text filled in. Works offline. Available where browsers support it: Chrome, Edge and Samsung Internet on Android, and Chrome and Edge on computers whose system has a share menu, but not on iPhone and iPad or in Firefox. An app installed earlier may take a while to show up in the share menu, until the browser updates it. No database migration.
- Study activity heatmap on the Study page: reviews on every day of the past year, with the total, the number of days studied and the longest streak. Point at a day or tap it to read it, or use the arrow keys.
- Retention for each deck: the Study page compares decks over the last 30 days, weakest first, and a deck's page shows its retention week by week for the last 12 weeks. Only cards that were due for review count, as in the retention figure at the top of the Study page. Both use the reviews already recorded, so earlier study shows up at once. No database migration.
- Study the cards of one note: when some of them are new or due, "Study 3 cards" appears below the note and starts a review of only those. Daily limits do not hold any of them back, but the answers count towards the limits as usual. No database migration.
- Skip or suspend a card while reviewing, with the buttons on the card or the keys S and X. A skipped card is left out until tomorrow and keeps its place in the schedule; a suspended one stays out until you resume it from its deck. Undo (Z) brings either back, and both sync to your other devices. No database migration.
- "Skip to content" link, the first Tab stop on every signed-in screen.
- Automated accessibility checks of every screen and dialog in both themes, and browser tests for using Nook without a mouse, run on every pull request.
- Version history for notes: the clock button in the editor lists earlier versions of a note, shows what changed since each one, and restores it (with Undo). While you edit, a version is kept every ten minutes or so, and whenever you delete a large part at once. Up to 50 versions are kept per note, thinned out evenly when there are more. The history works offline, syncs between devices and is part of JSON backups. "Delete history" removes a note's versions, and so does emptying the trash. Images used only in an earlier version are kept until that version is gone. Database migration `0004_note_versions` adds a new table, `note_versions`.
- Forgot password: a link on the sign-in page emails a reset link that works once and expires in an hour. Choosing a new password signs you in and signs out every other device. Sending email needs `SMTP_HOST`, `SMTP_USER` and `SMTP_PASSWORD` (see `docs/deployment.md`); without them the page says that reset is not available. No database migration.
- Show password button (an eye icon) in the password field on the sign-up and sign-in pages. The password starts hidden, and the button is named "Show password" or "Hide password" for screen readers.
- Images in notes: use the image button in the editor toolbar, paste, or drop files onto the text. Images are kept on the device, so they show offline, and sync to your other devices. PNG, JPEG, GIF, WebP and AVIF are accepted; large images are scaled down to 2,000 pixels on the long edge, with up to 4 MB per image and 50 MB per account. They also work in flashcards, are included in JSON backups, and are exported as files next to the notes in Markdown zips (downloading a single note with images gives a zip). Emptying the trash removes images only the deleted notes used, and Settings shows the space used with a button to remove unused images. Database migration `0003_note_attachments` adds two new tables, `attachments` and `attachment_files`.
- Edits made to the same note on two devices are merged instead of the later one replacing the other. Changes to different fields (title, notebook, pin, archive) are all kept, and so are changes to different lines of the text, including lines both devices added at the end. If both rewrote the same line, the later version stays in the note, the other is saved next to it as "(conflict copy)", and a message says so. A change that arrives while you are typing is merged into the text without moving your cursor. No database migration.
- Drag and drop in the notes sidebar: drag a notebook onto the top or bottom edge of another to place it before or after it, onto its middle to nest it inside, or onto the "Notebooks" heading to move it to the end of the top level. Drag a note from the list onto a notebook to file it, or onto Unfiled to take it out of its notebook. Moves that would put a notebook inside itself are not offered, and each drop shows a toast with Undo. Keyboard users can move the focused notebook with Alt+↑/↓ (reorder), Alt+→ (into the notebook above) and Alt+← (out of its parent); the new position is announced to screen readers and listed in the shortcut sheet. Reordering usually rewrites only the moved notebook.
- Bulk actions in the notes list: choose Select notes, or Ctrl/⌘+click and Shift+click notes, then move them to a notebook, add or remove tags, pin, archive or trash them together. Trashed notes can be restored together. Every action can be undone from its toast, which puts back only what the action changed and keeps edits made since. Dragging a selected note takes the whole selection along. While selecting, Ctrl/⌘+A selects the whole list and Esc stops; both are in the shortcut sheet.
- Markdown import brings in images. PNG, JPEG, GIF, WebP and AVIF files that notes show, written as `![alt](path)` or Obsidian's `![[photo.png]]`, are stored with the notes, so an Obsidian vault or Nook's own Markdown export comes back complete. Import the folder or a zip, or pick the images together with the `.md` files. Images are scaled down as when you add them yourself, identical ones are stored once, and those that cannot be found or no longer fit in the image storage are counted in the message and keep their path in the text. Importing files again adds the images to notes that were imported without them and not changed since. No database migration.
- Markdown import in Settings: pick `.md` files, a whole folder (an Obsidian vault, for example) or a zip, including Nook's own Markdown export. Folders become nested notebooks (existing notebooks with the same name are reused), YAML front matter `title`, `tags` and `created` are kept, and the file name is the title otherwise. Notes identical to one already in the same notebook are skipped, so importing the same files twice does not duplicate them. Hidden folders such as `.obsidian` and non-Markdown files are ignored, and single notes over 1 MB (or zips over 100 MB) are skipped. A note that only opens with a `---` horizontal rule keeps its text instead of being read as front matter.
- Keyboard shortcut reference sheet: press `?` anywhere outside a text field, or choose "Keyboard shortcuts" in the command palette, to see every shortcut grouped by where it works. Shortcut hints across the app (sidebar search, editor toolbar, quick capture, card editor, empty notes view) show ⌘ on Apple devices and Ctrl elsewhere.
- Per-deck study options: in a deck's settings, set its own new cards per day, reviews per day, learning steps and relearning steps (written like `1m 10m 1h 1d`). Blank fields use the defaults. Studying all decks honours each deck's limits and caps the total with the limits in Settings. Database migration `0002_deck_study_options` adds four nullable columns to `decks`.
- Task list checkboxes in the note preview (preview and split modes) can be clicked to tick or untick the item; the change is written back to the note's Markdown and saved like any other edit. Works for bulleted, numbered, nested and quoted task items.
- Cloze deletion cards: write `{{c1::answer}}` (optionally `{{c1::answer::hint}}`) in a note line or in the new Cloze mode of the card dialog. Each cloze number becomes its own card, with the hidden part shown in bold on the back.
- Browser tests of the main journeys, run on every pull request against a production build and Postgres: signing up and in, writing, tagging, searching, trashing and restoring notes, making and reviewing flashcards, writing offline, and merging edits from two devices. Run them with `npm run test:e2e`.
- Tests for the authentication endpoints, rate limiter, request validation (content type, same-origin checks, malformed JSON) and session token tampering.

### Changed

- Buttons that were only an icon now show their name: Notebooks, Sort, Select and New note above the notes list, the actions for selected notes, Suspend and Resume on cards, and sync and Settings at the top on phones. On a phone the note editor's actions are in a "More" menu with names.
- Closing or reloading Nook, or switching to another app, saves the open note at once. Before, words typed in the last half second were lost. If a note cannot be saved while you type, for example because the device is full, Nook now says so.

### Fixed

- Cards added to or studied in a deck while it is being deleted on another device no longer come up for review without a deck to edit or delete them in. The deck stays, with those cards, until you delete it again.
- `/api/health` reports a deployment that cannot work: it answers `503` when database migrations are missing or `AUTH_SECRET` is not set or too short, and says which. Previously it answered `ok` while signing up failed. The migration script no longer prints notices that look like errors in the build log.
- Signing up on a deployment without a valid `AUTH_SECRET` no longer leaves an account behind. The sign-up failed, but trying again after setting the secret said that the address was already taken.
- Opening a link to a page in Nook while signed out goes to that page after signing in or signing up. Previously it always ended on the start page.
- On phones, a deck with a long name no longer pushes the deck list past the edge of the Study page.
- Reviewing with a screen reader or the keyboard: focus moves to the answer when it is shown and to the next question after rating, so both are read out. Previously focus was lost at every step. Enter and Space press the button or link that has focus (Undo, or back to Study) instead of showing the answer. That includes the ratings: pressing Enter on "Again", for example, used to rate the card Good.
- Holding a key down during a review acts on one card only. Previously holding Space or Enter kept showing answers and rating them Good, card after card.
- When an answer, a skip or an undo cannot be saved during a review, for example because the device is full, the page says so and the buttons keep working. Previously they stayed disabled until the page was reloaded.
- Any other change that cannot be stored on the device, for example because it is full, now says so: saving a card, a saved link, a deck, a notebook or a tag, and pinning, moving or deleting. Dialogs stay open and keep what was typed. Previously nothing happened and nothing was said.
- Pressing a key twice in quick succession during a review never answers, skips or suspends the same card twice. Previously this could happen while the next card was still loading, and Undo then seemed to do nothing the first time. A key pressed at the very moment the next card appears is no longer ignored.
- Pressing Undo twice in quick succession during a review no longer skips an answer: previously the earlier answer stayed as it was but could no longer be undone.
- Answering a card, or undoing an answer, a skip or a suspension, no longer brings back the old text of a card that was edited on another device in the meantime, nor a card that was deleted there.
- Showing the next answer right after rating a card works every time. Previously a quick key press could be undone while the rating was still being saved.
- Focus is no longer lost when the item being used goes away: after moving a note to the trash or closing it on a phone, deleting a saved link or a card, removing a tag, or choosing "Add another" in the card dialog.
- Signing out while offline ends the session. Previously the browser stayed signed in on the server, so opening Nook there once it was back online went straight into the account without a password, and "Sign out of all devices" never reached the other devices. Now the sign-in page stays, and the sign-out is sent as soon as the connection is back.
- Tags can be edited with the keyboard and on touch screens: choose a tag in the sidebar, then the button next to the "Tags" heading. Previously this needed a double-click or right-click.
- The theme and tag colour choices work with the arrow keys, the command palette scrolls to the item chosen with the arrow keys, and the list of keyboard shortcuts can be scrolled from the keyboard in every browser.
- Messages with an Undo button stay while you point at them or focus the button.
- Screen readers hear which screen, notebook, tag and note is current, which notes are pinned, how many search results there are as you type, and which saved link or card a button belongs to.
- A notebook no longer disappears from the sidebar when the one it is in is deleted on another device, or when two devices move notebooks into each other. It moves to the top level.
- An edit saved at the moment its notebook is deleted, and a note restored while the trash is being emptied, are no longer lost.
- Names such as `user_id` and `MAX_BUFFER_SIZE`, and sums such as 2 * 3 * 4, are shown as written in note previews, card lists and search results, and search finds them by any of their words. Previously their underscores and asterisks were taken for emphasis and removed, which joined the words, even inside code. Notes with thousands of blank lines or unclosed brackets no longer slow the app down.
- Better contrast for placeholder text, highlighted search matches and, in the dark theme, error messages and delete buttons.
- Opening a second card from search or the command palette opens that card. Previously only the first one opened until the app was reloaded. The same went for opening the same saved link twice, "Save a link" in the command palette, and searching for something else from the command palette.
- When the card you just answered is the only one left and comes straight back, its answer is hidden again. Previously it was already showing.
- A new review session starts at zero. Previously, coming back to the review page showed progress and an Undo left over from the last session, and an answer that was already showing.
- Images added to a note are visible while writing, as thumbnails above the text. Previously only their Markdown (`![name](attachment:…)`) showed until you switched to Preview or Split. Choosing a thumbnail opens the preview.
- Notebooks you open in the notes sidebar are still open when you come back or reload. Previously they were all closed again each time. This is remembered on each device and does not sync; signing out clears it. No database migration.
- Notebook expand and collapse buttons in the sidebar are named after their notebook ("Expand Science") and report whether they are open, instead of every one being announced as "Expand". Repeating a keyboard move that cannot go any further (Alt+↑ on the first notebook, for example) is announced again each time.
- Dialogs now put focus where you would start typing: the first field of a form dialog (new deck, notebook, tag, link, card) and "Stay signed in" in the sign-out warning. Previously focus landed on the Close button. When a dialog closes, by Escape, the Close button or a form action, focus returns to the control that opened it.
- Restoring a note from the trash, or undoing its deletion, brings its tags back. Previously the tags were lost.
- Settings buttons are named for what they do, so screen readers no longer hear two identical "Download" buttons: "Download full backup (JSON)", "Download notes as Markdown (zip)" and "Choose file to restore from backup" (the visible labels are unchanged).
- The sync status button in the sidebar is announced once instead of twice.
- With Nook open in two tabs, signing out in one and signing in to a different account no longer mixes the two accounts. Previously the other tab stayed open on the first account and synced with the second, copying notes between them. Now the other tab follows, and the server refuses data meant for another account.
- The All / To read / Read filter on the Saved page is a group of toggle buttons that report which one is on, instead of tabs without tab panels.
- Accounts with a lot of text can sync a new device. Previously a sync that had to return more than 4.5 MB at once failed every time; it is now split into parts. Uploads of long notes in scripts such as Chinese or Arabic, which take more bytes per character, are split correctly too.
- One item the server cannot accept no longer stops everything else from syncing. An item that is too long stays on the device and the sync status names it. Invisible NUL characters in pasted or imported text, which made every sync fail, are left out.
- Words typed in the last moments before closing a note could be lost if an autosave was still running.
- When a note cannot be saved at the moment you leave it, for example because the device is full, its text is still there when you open the note again, and Nook tries again to save it. Previously the last words typed were lost.
- When the browser does not let Nook open its storage on the device, for example because the device is full, Nook says so and offers to try again. Previously the loading sign stayed forever.
- Text typed just before pinning, moving or deleting a note could be lost, or the pin, move or delete undone, when it happened in the same instant as an autosave or a sync. Both changes are now kept.
- Restoring a backup never replaces newer changes, also on a device that has not synced yet. Previously, restoring an old backup right after signing in on a new device could put old versions back everywhere.
- A backup with an item that is too long to sync can be restored, and a damaged item no longer makes the whole file unusable: it is left out and the message says so. If restoring fails halfway, nothing is changed.
- Writing stays smooth with thousands of notes. Previously every save made typing stall, by about half a second with 5,000 notes; the notes list also opens faster.
- Dialogs are now named by their title, so screen readers announce which dialog opened.
- Deck study options form: each invalid field now shows its own message under it, is marked invalid for assistive technology (with the message and the "leave blank" hint linked as its description), and receives focus after a failed save. Previously one combined message appeared at the bottom of the form.
- Task list checkboxes in the note preview are named after their task text, so screen readers announce which item a checkbox ticks instead of a generic "Mark task as done" for every item.

## [0.1.0] - 2026-12-15

### Added

- Email and password accounts with HTTP-only signed session cookies and sign-out on all devices.
- Local-first data layer in IndexedDB with an outbox, and a sync API backed by Postgres (last-write-wins, soft deletes, paged incremental pulls).
- Markdown notes with write, split and preview modes, toolbar, shortcuts, list continuation and autosave.
- Nested notebooks, coloured tags, pinning, archive, and trash with undo.
- `[[Wiki links]]` between notes with backlinks.
- Full-text search across notes, bookmarks and cards with typo tolerance, filters and highlighted snippets; Ctrl/⌘+K command palette.
- Decks and flashcards; generate cards from `Question :: Answer` and `Q:`/`A:` lines in notes.
- Spaced-repetition scheduler with learning steps, lapses and ease; keyboard review sessions with undo.
- Study statistics: due counts, streak, retention, 30-day history, 7-day forecast.
- Bookmarks with tags, notes and a reading list.
- Installable offline PWA with a service worker.
- JSON backup and merge-restore; Markdown zip export.
- Light and dark themes; responsive layout with mobile navigation.
- CI workflow, deployment guide and architecture documentation.
