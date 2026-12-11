# Folio

Folio is a personal reading library built with React, TypeScript, Vite, Tailwind CSS, shadcn/ui and Radix primitives, Lucide, Supabase, and Open Library.

## Run locally

Use Node.js 24 LTS, or Node.js 22.12 or newer on the 22.x line.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. With both Supabase values unset, Folio opens a labeled demo with sample books. Demo changes persist in that browser's local storage, and the demo Notebook (highlights, notes, photos and conversations) persists in that browser's IndexedDB. Demo data and account data are independent. Export the demo to Markdown and import it into an account if you want to transfer its titles, authors, statuses, and completion dates.

```sh
npm test
npm run build
npm run preview
```

The build output is in `dist/`. Serve it over HTTPS for production so clipboard access and secure browser capabilities are available. Book URLs use hash routes, so the static host can serve them without route rewrites. The web manifest provides a foundation for future installability. Offline caching and an install flow are outside Phase 1.

## Enable accounts and sync

1. Create or select a Supabase project. Run the migrations in order in the SQL Editor: [library](supabase/migrations/001_library.sql), [highlights](supabase/migrations/002_highlights.sql), [book annotations](supabase/migrations/003_book_annotations.sql), and [notebook](supabase/migrations/004_notebook.sql). The notebook migration also creates the private `notebook-assets` storage bucket for passage photos and copies existing highlights and page notes into the Notebook; the original `highlights` table is left unchanged. A linked Supabase CLI project can apply the same migrations.
2. Enable the **Email** authentication provider. In Authentication → URL Configuration, set **Site URL** to your public app origin and add your development and deployment URLs as allowed redirects. For the default dev server, add `http://localhost:5173/` or the exact loopback URL you use.
3. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` using the project's URL and browser-safe publishable key. A legacy anon key also works. Keep administrative keys out of frontend configuration.
4. Restart Vite or rebuild the deployment. Create an account, confirm your email if required, and sign in with the same account on both devices. The app refreshes on return to the tab and periodically while open.

Check the project's email delivery settings if confirmation messages do not arrive. The migrations apply account-scoped row-level security to books, reading records, preferences, notes, and highlights. Bibliographic copies are scoped to each account so manually entered books and corrections stay private. Open Library work IDs provide a stable identity for duplicates.

## Import and export

Open **Settings → Import library** and upload or paste Markdown. Folio reads numbered or bulleted entries under status and year headings. Use `Title — First Author; Second Author` for predictable parsing. The preview lets you assign a status to each ambiguous section and edit individual records. A year is saved as a completion year only for a book marked Read. An undated completion stays undated.

Import automatically checks Open Library for covers and book details. Use **Match metadata** to review matches before importing. Unmatched entries retain their original information. The preview flags possible duplicates before import. Imports can be retried, and any failures are reported by title. Metadata lookups send your search terms to Open Library. Use **Run in background** during import to keep browsing Folio in the same tab. Open the status in the sidebar or Settings to return to the job. Leave the tab open until it finishes.

Settings also offers Markdown, full-fidelity versioned JSON, and CSV downloads. **Copy reading context** copies a concise status-and-year-organized outline with ratings. The JSON format is available for future restoration or migration.

### Notebook export and backup

- **One book's Notebook:** on the book page, open **⋯ → Export notebook**. The Markdown file lists highlights and notes, then conversations. Passages are quoted as the author's words, your notes are marked **Note:**, and AI answers are marked **Companion (AI):**.
- **One conversation:** in the Notebook, open a conversation card's **⋯ → Export** for a Markdown file.
- **Copy a highlight:** a highlight card's **⋯ → Copy** copies the passage, its reference and your note.
- **Full backup:** **Settings → Export → Notebook backup** saves one JSON file (`folio-notebook-backup.json`, format `folio-notebook`, version 1). It holds every highlight, note, passage, conversation, message and reading angle, plus any retained photos as base64, with their IDs, so the links between books, passages, photos and conversations are kept. Book titles and authors are included so a backup can be matched to another library. Usage records, settings and credentials are never included.

To restore a backup:

1. Make sure the books are in your library. Import or export the library itself through the Markdown, JSON or CSV options above; the Notebook backup doesn't contain the library.
2. Open **Settings → Restore notebook → Restore** and choose the backup file.
3. Folio matches each book by its ID, then by title and first author, and adds that book's Notebook with new IDs. Books it can't find are skipped and counted in the message. A book's reading angle is restored only if it doesn't already have one.

Restoring adds to what's already there, so restoring the same file twice creates duplicates. Restored entries take the date of the restore.

The test fixture at [tests/fixtures/reading-list.md](tests/fixtures/reading-list.md) is the example from the brief. Supply your full reading list through Settings to import the complete history.

## Notebook capture and text reading

Adding and editing highlights use one form: a page of its own on phones (the back gesture closes it), and a drawer from the right on larger screens. The passage can be typed, pasted, or read from a photo: **Scan text** opens the system photo picker (on a phone: the camera, the photo library or files; on a computer: a file chooser), and on a computer photos can also be dropped or pasted into the form. A progress bar shows while the text is read, then the text is added to the end of the passage for correcting. The photo itself is not kept. Highlights saved earlier with a note keep it, and it can still be edited.

Text is read on the device with [Tesseract.js](https://github.com/naptha/tesseract.js); photos are never sent anywhere to be read. On first use the browser downloads the recognition engine and the English model (about 10 MB) from the jsDelivr CDN and caches them. One reader is shared across captures and shuts down after three idle minutes to free memory. Before reading, the photo is converted to grey, its contrast is stretched only when the page is dim or washed out, and small photos are enlarged so the text reaches a readable size. Paragraph breaks are kept, words hyphenated across lines are rejoined, and stray marks from the page edge or gutter are left out. The recognized text is stored with the passage, so it is never read twice.

**Benchmarking on a phone.** The recognition time and confidence are saved with each passage (`recognition` on `notebook_passages`), and can be read from the Supabase table editor.

To open the dev server on a phone, run `npm run dev -- --host` and open the printed Network address on the same Wi-Fi network. The phone reaches it over plain HTTP, so copying to the clipboard is unavailable there.

## Reading companion

Ask questions about a book, or about a highlight or note in its Notebook, and keep the conversation in the Notebook. **Ask** on a book's page starts a conversation about the book; **Ask about this** in a highlight's or note's menu starts one with that passage or note attached; **Continue** reopens a saved conversation.

**Setup.** Copy `.env.example` to `.env.local` and set:

- `ANTHROPIC_API_KEY`: a key from the [Anthropic Console](https://console.anthropic.com). It stays on the server and never reaches the browser.
- `FOLIO_ACCESS_TOKEN`: any long random string. Other devices, such as your phone, enter it once; this computer never needs it.
- `FOLIO_MONTHLY_BUDGET_USD`: the most the companion may spend in a calendar month (default 5). Once you change the budget in Settings, that value is used instead.
- `FOLIO_AI_PROVIDER=mock`: optional, for free canned answers while trying things out.

Restart `npm run dev` (or `npm run build && npm run preview`) after changing them. The companion runs inside the Vite dev and preview servers at `/api/companion`; a static deployment has no companion.

**Models.** Answers use the Standard tier: Claude Haiku 5.5 at low effort, up to 1,500 output tokens. At $0.10 per million input tokens and $0.50 per million output tokens, a typical question with a passage costs well under a tenth of a cent. Models, limits and prices are set in `server/pricing.json`.

**Context.** The **Context** button (the settings icon next to Send) opens a sheet with two optional extras: a reading angle for the book (what you want to explore in it; saved per book and used whenever it has text; clear it to stop), and **Compare with other books I've read**, which sends the titles and authors (and ratings) of up to 60 books you're reading or have read. Both are off until you set them.

**Spending limit.** Before each request the server reserves its worst possible cost (every input character counted as a token, plus the full output allowance) and refuses the request if that would exceed the month's budget. When the answer finishes, the reservation is replaced by the cost from the token counts Anthropic reports. A stopped or failed request that had started is counted at its worst case. Every paid request is recorded in `.folio/ai-ledger.json`, which is not committed. These are Folio's estimates, not your Anthropic invoice; also set a spend limit in the Anthropic Console as a second safeguard.

**Usage in Settings.** The **Usage** section in Settings shows this month's spending against the budget, today's, the all-time total, the average per conversation, and spending by model and by feature, all from the server's ledger. The monthly budget can be changed there only on the computer running Folio; an unlocked phone sees it but can't raise it.

**What is sent.** Each question sends the book's title, authors, year and publisher description, the attached passages and notes, the reading angle (when set in Context), the titles of other books you've read (only when library context is on), and the most recent part of the conversation (up to 16 turns or about 16,000 characters). The whole conversation stays in the Notebook. Nothing is sent until you ask a question. Photos are read on your device and never sent.

**Security limits of this prototype.** There are no user accounts on the companion server. Requests from this computer are always allowed; other devices need the access code, which the server remembers in an HttpOnly cookie. Requests from other websites are refused. The phone reaches the dev server over plain HTTP, so the code and conversations cross your Wi-Fi unencrypted: use it only on a network you trust, and never expose the server to the internet.

## Code map

- `src/library.ts` defines library records, status transitions, duplicate detection, search, filtering, and sorting.
- `src/store.ts` handles persistence through a common interface for Supabase and demo storage.
- `server/` holds the reading companion server: the endpoint (`companion.ts`), the AI providers (`providers.ts`), prices and models (`pricing.json`) and the spending ledger (`budget.ts`). `src/ai/` holds the prompt and the browser client.
- `src/capture/` holds image handling (`image.ts`: rotate, crop, compress, prepare for reading) and on-device text reading (`ocr.ts`).
- `src/notebook/` holds the Notebook data layer: `repository.ts` defines the interface, `supabase.ts` syncs signed-in accounts (tables plus the `notebook-assets` bucket), and `local.ts` stores the demo Notebook in IndexedDB.
- `src/open-library.ts` handles external lookup and bounded in-memory caches.
- `src/markdown.ts` handles Markdown parsing and all export serializers.
- `src/components/` holds the reusable UI primitives and library workflows.

## Reading Insights

Open **Insights** to explore books completed by year, recorded subjects and genres, authors and perspectives, and Artist, Warrior, and Philosopher exposure. Insights covers books marked Read. Chart rows open the contributing books in Library with the Read filter applied. Custom ranges include year-only completion records when the entire year falls within the range.

Use **Classify** on a book’s detail page to process a book with AI. The Library filter and sort menus let you explore each archetype’s weight. The 0% filter selects classified books with zero weight for that archetype. **Unclassified** selects books awaiting AI classification. Insights averages the weights across classified books and reports coverage separately.

Author perspectives use previously saved author metadata where available. Missing values appear as Unknown. Author counts use a linked identifier when known and otherwise group by normalized credited name. Nationality, book setting, and cultural perspective remain separate in saved profiles.

Export the profile as Markdown or JSON through the Settings export menu. JSON v2 retains the library records and adds a `profile` object with per-entry classifications, author metadata, and statistics for all books marked Read. The Markdown profile follows the reading list so titles and completion history remain compatible with the Markdown importer.

Phase 3 stores profile data in a versioned, workspace-scoped local storage record named `folio-reading-profile-v1:<workspace>`. The existing library records are unchanged. Profile classifications join on stable reading-entry IDs. `src/insights/classification.ts`, `statistics.ts`, and `export.ts` expose structured calculations and data suitable for a future external integration. `src/insights/store.ts` defines the replaceable storage interface. Insights runs without API credentials or inference.

Profile exports include the AI weights, source, rationale, and update date. Folio reads older profiles and retains saved AI assessments and other profile metadata.

### External AI classification

Choose **Classify** on a book’s detail page to open the prompt and provider options in a side panel. **Copy & open** opens the provider. [Claude Desktop’s documented deep link](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link) opens a prefilled draft. The app also offers a Claude web fallback. ChatGPT, Gemini, and custom URLs open in a new tab with the prompt copied for pasting. If clipboard access is unavailable, expand **Classification prompt** to copy it manually.

After generating a response in the external app, paste its JSON into Folio and select **Preview response**. Review the three percentages and rationale, then select **Save classification**. The stored classification and exports record the provider, date, rationale, and external AI source. Folio uses a local clipboard and URL handoff throughout.
