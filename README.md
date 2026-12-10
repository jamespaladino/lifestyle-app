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

Import automatically checks Open Library for covers and book details. Use **Match metadata** to review matches before importing. Unmatched entries retain their original information. For books already in your library, use **Settings → Sync book details** or the Library’s book action menus. The preview flags possible duplicates before import. Imports can be retried, and any failures are reported by title. Metadata lookups send your search terms to Open Library. Use **Run in background** during import or metadata lookup to keep browsing Folio in the same tab. Open the status in the sidebar or Settings to return to the job. Leave the tab open until it finishes.

Settings also offers Markdown, full-fidelity versioned JSON, and CSV downloads. **Copy reading context** copies a concise status-and-year-organized outline with ratings. The JSON format is available for future restoration or migration.

The test fixture at [tests/fixtures/reading-list.md](tests/fixtures/reading-list.md) is the example from the brief. Supply your full reading list through Settings to import the complete history.

## Notebook capture and text reading

On a book's page, **Capture** (the camera button) opens a phone's rear camera directly; on a computer it opens the capture dialog, where you can choose, drop, or paste a photo or type the passage. Pasting an image or text anywhere on a book's page, or dropping an image on it, also starts a capture. The page is read as soon as the photo opens, and its paragraphs appear as text you tap to keep or leave out. **Save highlight** stores the chosen paragraphs; the photo is cropped to them automatically, rotated, and compressed to a 2000 px JPEG. **Edit text** corrects the reading, **Adjust photo** (or tapping the thumbnail) offers manual crop, rotation, retake, replace, and remove, and **More details** holds the chapter, your note, and whether to keep this photo. The page number starts at the last page you captured in that book. **Note** writes a note.

Settings → Capture sets whether photos are kept by default and whether reading details are shown. Both apply to the current device.

Text is read on the device with [Tesseract.js](https://github.com/naptha/tesseract.js); photos are never sent anywhere to be read. On first use the browser downloads the recognition engine and the English model (about 10 MB) from the jsDelivr CDN and caches them. One reader is shared across captures and shuts down after three idle minutes to free memory. Before reading, the cropped photo is converted to grey, its contrast is stretched only when the page is dim or washed out, and small crops are enlarged so the text reaches a readable size. Paragraph breaks are kept, words hyphenated across lines are rejoined, and the paragraphs found can be included or left out individually. The recognized text is stored with the passage, so it is never read twice.

**Benchmarking on a phone.** With **Show reading details** on, the capture dialog shows how long recognition took, how long the reader took to start (first use only), the confidence, and whether contrast was enhanced. Readings below 60% confidence always show their confidence and offer a retake, a tighter crop, or manual editing. The time and confidence are also saved with each passage (`recognition` on `notebook_passages`).

To open the dev server on a phone, run `npm run dev -- --host` and open the printed Network address on the same Wi-Fi network. The phone reaches it over plain HTTP, so copying to the clipboard is unavailable there.

## Code map

- `src/library.ts` defines library records, status transitions, duplicate detection, search, filtering, and sorting.
- `src/store.ts` handles persistence through a common interface for Supabase and demo storage.
- `src/capture/` holds image handling (`image.ts`: rotate, crop, compress, prepare for reading) and on-device text reading (`ocr.ts`).
- `src/notebook/` holds the Notebook data layer: `repository.ts` defines the interface, `supabase.ts` syncs signed-in accounts (tables plus the `notebook-assets` bucket), and `local.ts` stores the demo Notebook in IndexedDB.
- `src/open-library.ts` handles external lookup and bounded in-memory caches.
- `src/markdown.ts` handles Markdown parsing and all export serializers.
- `src/components/` holds the reusable UI primitives and library workflows.

## Reading Insights

Open **Insights** to explore books completed by year, recorded subjects and genres, authors and perspectives, and Artist, Warrior, and Philosopher exposure. Insights covers books marked Read. Chart rows open the contributing books in Library with the Read filter applied. Custom ranges include year-only completion records when the entire year falls within the range.

Use **Classify** on a book’s detail page or **Classify books** in Settings to process books with AI. The Library filter and sort menus let you explore each archetype’s weight. The 0% filter selects classified books with zero weight for that archetype. **Unclassified** selects books awaiting AI classification. Insights averages the weights across classified books and reports coverage separately.

Author perspectives use previously saved author metadata where available. Missing values appear as Unknown. Author counts use a linked identifier when known and otherwise group by normalized credited name. Nationality, book setting, and cultural perspective remain separate in saved profiles.

Export the profile as Markdown or JSON through the Settings export menu. JSON v2 retains the library records and adds a `profile` object with per-entry classifications, author metadata, and statistics for all books marked Read. The Markdown profile follows the reading list so titles and completion history remain compatible with the Markdown importer.

Phase 3 stores profile data in a versioned, workspace-scoped local storage record named `folio-reading-profile-v1:<workspace>`. The existing library records are unchanged. Profile classifications join on stable reading-entry IDs. `src/insights/classification.ts`, `statistics.ts`, and `export.ts` expose structured calculations and data suitable for a future external integration. `src/insights/store.ts` defines the replaceable storage interface. Insights runs without API credentials or inference.

Profile exports include the AI weights, source, rationale, and update date. Folio reads older profiles and retains saved AI assessments and other profile metadata.

### External AI classification

Choose a provider in **Settings → Default AI provider**. Choose **Classify** on a book’s detail page to open the prompt and provider options in a side panel. **Copy & open** opens the provider. [Claude Desktop’s documented deep link](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link) opens a prefilled draft. The app also offers a Claude web fallback. ChatGPT, Gemini, and custom URLs open in a new tab with the prompt copied for pasting. If clipboard access is unavailable, expand **Classification prompt** to copy it manually.

After generating a response in the external app, paste its JSON into Folio and select **Preview response**. Review the three percentages and rationale, then select **Save classification**. The stored classification and exports record the provider, date, rationale, and external AI source. Folio uses a local clipboard and URL handoff throughout.
