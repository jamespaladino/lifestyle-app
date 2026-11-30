# Folio

Folio is a personal reading library built with React, TypeScript, Vite, Tailwind CSS, shadcn/ui and Radix primitives, Lucide, Supabase, and Open Library.

## Run locally

Use Node.js 24 LTS, or Node.js 22.12 or newer on the 22.x line.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. With both Supabase values unset, Folio opens a labeled demo with sample books. Demo changes persist in that browser's local storage. Demo data and account data are independent. Export the demo to Markdown and import it into an account if you want to transfer its titles, authors, statuses, and completion dates.

```sh
npm test
npm run build
npm run preview
```

The build output is in `dist/`. Serve it over HTTPS for production so clipboard access and secure browser capabilities are available. Book URLs use hash routes, so the static host can serve them without route rewrites. The web manifest provides a foundation for future installability. Offline caching and an install flow are outside Phase 1.

## Enable accounts and sync

1. Create or select a Supabase project. Run [the library migration](supabase/migrations/001_library.sql) in its SQL Editor, or apply it with `supabase db push` from a linked Supabase CLI project.
2. Enable the **Email** authentication provider. In Authentication → URL Configuration, set **Site URL** to your public app origin and add your development and deployment URLs as allowed redirects. For the default dev server, add `http://localhost:5173/` or the exact loopback URL you use.
3. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` using the project's URL and browser-safe publishable key. A legacy anon key also works. Keep administrative keys out of frontend configuration.
4. Restart Vite or rebuild the deployment. Create an account, confirm your email if required, and sign in with the same account on both devices. The app refreshes on return to the tab and periodically while open.

Check the project's email delivery settings if confirmation messages do not arrive. The migration separates bibliographic records, personal reading records, and preferences, and applies row-level security to all three tables. Bibliographic copies are scoped to each account so manually entered books and corrections stay private. Open Library work IDs provide a stable identity for duplicates.

## Import and export

Open **Settings → Import library** and upload or paste Markdown. Folio reads numbered or bulleted entries under status and year headings. Use `Title — First Author; Second Author` for predictable parsing. The preview lets you assign a status to each ambiguous section and edit individual records. A year is saved as a completion year only for a book marked Read. An undated completion stays undated.

Import automatically checks Open Library for covers and book details. Use **Match metadata** to review matches before importing. Unmatched entries retain their original information. For books already in your library, use **Settings → Sync book details** or the Library’s book action menus. The preview flags possible duplicates before import. Imports can be retried, and any failures are reported by title. Metadata lookups send your search terms to Open Library. Use **Run in background** during import or metadata lookup to keep browsing Folio in the same tab. Open the status in the sidebar or Settings to return to the job. Leave the tab open until it finishes.

Settings also offers Markdown, full-fidelity versioned JSON, and CSV downloads. **Copy reading context** copies a concise status-and-year-organized outline with ratings. The JSON format is available for future restoration or migration.

The test fixture at [tests/fixtures/reading-list.md](tests/fixtures/reading-list.md) is the example from the brief. Supply your full reading list through Settings to import the complete history.

## Code map

- `src/library.ts` defines library records, status transitions, duplicate detection, search, filtering, and sorting.
- `src/store.ts` handles persistence through a common interface for Supabase and demo storage.
- `src/open-library.ts` handles external lookup and bounded in-memory caches.
- `src/markdown.ts` handles Markdown parsing and all export serializers.
- `src/components/` holds the reusable UI primitives and library workflows.

## Reading Insights

Open **Insights** to explore books completed by year, recorded subjects and genres, authors and perspectives, and Artist, Warrior, and Philosopher exposure. Insights covers books marked Read. Chart rows open the contributing books in Library with the Read filter applied. Custom ranges include year-only completion records when the entire year falls within the range.

Use **Edit classification** on a book or in the bulk actions menu to manage archetype weights. To select books from across the library, go to **Settings → Reading data → Classify books**. Use **Edit book information** to change genres and subjects. Moving a slider adjusts the other two proportionally in five-point steps so the weights total 100%. Use **Mark unclassified** to clear an existing classification. Use the Library filter and sort menus to explore each archetype’s weight separately. The 0% filter selects classified books with zero weight for that archetype. **Unclassified** selects books without a weight distribution.

Use **Classification rules** in Settings to edit the keyword mapping. A rule like `Stoicism = Philosopher: 75, Warrior: 25` adds the listed points when its normalized word or phrase appears in a title, subtitle, description, genre, subject, or tag. Folio counts each matching rule once and normalizes the summed points. Insights averages the weights across classified books and reports coverage separately. These percentages estimate the book’s thematic emphasis. Manual overrides survive updates to metadata and rules.

Author perspectives use previously saved author metadata where available. Missing values appear as Unknown. Author counts use a linked identifier when known and otherwise group by normalized credited name. Nationality, book setting, and cultural perspective remain separate in saved profiles.

Export the profile as Markdown or JSON through the Settings export menu. JSON v2 retains the library records and adds a `profile` object with per-entry classifications, matched rules, author metadata, and statistics for all books marked Read. The Markdown profile follows the reading list so titles and completion history remain compatible with the Markdown importer.

Phase 3 stores profile data in a versioned, workspace-scoped local storage record named `folio-reading-profile-v1:<workspace>`. The existing library records are unchanged. Profile classifications join on stable reading-entry IDs. `src/insights/classification.ts`, `statistics.ts`, and `export.ts` expose structured calculations and data suitable for a future external integration. `src/insights/store.ts` defines the replaceable storage interface. Insights runs without API credentials or inference.

Weighted classifications expose `weights`, `source`, `rationale`, and `updatedAt` in profile exports. The local profile reader migrates prior manual assignments to equal whole percentages, keeps explicit unclassified overrides, and preserves custom rules and other metadata. Historical manual records carry an unknown update date when none was stored. The source model reserves `ai` for future integrations. A future client can use the validated assessment model and stable reading-entry IDs.

### External AI classification

Choose a provider in **Settings → Default AI provider**. Choose **Ask AI** while editing a book’s classification to open the prompt and provider options in a side panel. **Copy & open** opens the provider. [Claude Desktop’s documented deep link](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link) opens a prefilled draft. The app also offers a Claude web fallback. ChatGPT, Gemini, and custom URLs open in a new tab with the prompt copied for pasting. If clipboard access is unavailable, expand **Classification prompt** to copy it manually.

After generating a response in the external app, paste its JSON into Folio and select **Preview response**. Review or adjust the three percentages and rationale, then confirm any replacement before saving. The stored classification and exports record the provider, date, rationale, and external AI source. Folio uses a local clipboard and URL handoff throughout.
