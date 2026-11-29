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

Open **Settings → Import library** and upload or paste Markdown. Folio reads numbered or bulleted entries under status and year headings. Use `Title — First Author; Second Author` for predictable parsing. The preview lets you assign a status to each ambiguous section and edit individual records. A year is saved as a completion year only for a book marked Finished. An undated completion stays undated.

Import automatically checks Open Library for covers and book details. Use **Match metadata** to review matches before importing. Unmatched entries retain their original information. For books already in your library, use **Settings → Sync book details** or the Library’s book action menus. The preview flags possible duplicates before import. Imports can be retried, and any failures are reported by title. Metadata lookups send your search terms to Open Library. Use **Run in background** during import or metadata lookup to keep browsing Folio in the same tab. Open the status in the sidebar or Settings to return to the job. Leave the tab open until it finishes.

Settings also offers Markdown, full-fidelity versioned JSON, and CSV downloads. **Copy reading context** copies a concise status-and-year-organized outline with ratings. The JSON format is available for future restoration or migration.

The test fixture at [tests/fixtures/reading-list.md](tests/fixtures/reading-list.md) is the example from the brief. Supply your full reading list through Settings to import the complete history.

## Code map

- `src/library.ts` defines library records, status transitions, duplicate detection, search, filtering, and sorting.
- `src/store.ts` handles persistence through a common interface for Supabase and demo storage.
- `src/open-library.ts` handles external lookup and bounded in-memory caches.
- `src/markdown.ts` handles Markdown parsing and all export serializers.
- `src/components/` holds the reusable UI primitives and library workflows.
