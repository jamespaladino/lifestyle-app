# Folio

Folio is a personal reading library and AI reading companion built with React, TypeScript, Vite, Tailwind CSS, shadcn/ui and Radix primitives, Lucide, Supabase, and Open Library.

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

The build output is in `dist/`. A static host can serve Library and external AI sharing directly, since Folio uses hash routes. In-app AI requires the same-origin Discover API.

## Configure Discover

1. Open **Settings → AI**, choose OpenAI, Anthropic, Google Gemini, or OpenRouter, and enter the provider’s API key.
2. Select **Test connection** to verify access to the provider’s model catalog. Choose a default model and use **Use as default provider** to switch providers. You can select a different connected provider or model in Discover.
3. Open **Discover**, ask a question, and use **Library on/off** to inspect or change the context. Personal notes are opt-in. **Ask AI** on a book’s detail page opens Discover with the book attached.
4. To work with an external AI application, enter a question and select **Share with external AI**. Copy the package, open ChatGPT, Claude, Gemini, or another app, and paste it. You can also copy reading context from Settings.

Provider API usage is billed directly to your provider account. Consumer subscriptions generally exclude API credits. A model may appear in the provider catalog even if your key lacks permission or credits to generate with it. Provider-reported token totals appear when available. Folio sends the recent conversation and a bounded snapshot of enabled reading context for each submitted question.

| Provider | Text model catalog | Interactive recommendations | Optional web search |
| --- | --- | --- | --- |
| OpenAI | OpenAI model API | Tool-capable models | Supported Responses API models |
| Anthropic | Anthropic model API | Tool-capable models | Supported Claude models with provider access |
| Google Gemini | Gemini model API | Tool-capable models | Supported Gemini models through Google grounding |
| OpenRouter | Models available to the user | Models advertising tool support | Unavailable in this release |

Folio uses Vercel AI SDK Core on the server with provider adapters. [Vercel AI SDK streaming and tools](https://ai-sdk.dev/docs/reference/ai-sdk-core/stream-text) · [OpenRouter adapter](https://ai-sdk.dev/providers/community-providers/openrouter)

Web search is off by default. Search and structured recommendation cards are used on separate Gemini turns due to differing support for combining grounding with custom tools. Recommendation cards validate model-provided book data and look up titles and authors through Open Library. Choose a result when the match is ambiguous. Library and external sharing work with zero AI credentials.

### Credentials and deployment

Keys pasted into Settings live in the current tab’s application memory and clear on reload or removal. The browser sends the key in an Authorization header to Folio’s same-origin server, which forwards requests to the selected provider. Keys are excluded from conversation records, conversation context, library exports, and frontend build configuration. The session key is accessible within the running page, so serve trusted code and use HTTPS for both the UI and API in a hosted environment. Proxy and request instrumentation should redact Authorization headers and avoid logging request bodies.

For personal development, the optional `FOLIO_*_API_KEY` values in [`.env.example`](.env.example) can be set in `.env.local`. They are available for direct loopback connections to `npm run dev` and `npm run preview`. Select **Test connection** without entering a key to use the local environment. Removing a connection clears Folio’s session state. To remove a local environment key, clear its configuration and restart Vite.

Run a production build and serve it with the Node server:

```sh
npm run build
npm start
```

The server listens on `127.0.0.1:4173` by default. Set `FOLIO_HOST` and `PORT` if your deployment requires a different binding, and keep `/api/discover/*` on the same origin behind HTTPS with response buffering disabled for streaming. The production entry point accepts only session BYOK credentials. This prototype provides no API account authorization or managed credential vault. Hosting publicly requires deployment-level access controls and operational limits appropriate to your environment.

Discover preferences, messages, and attached book snapshots persist locally for the current Folio workspace. Book information and personal context may appear in stored replies and can be part of recent conversation history even after the library context toggle is turned off. Start a fresh conversation for an exchange without previous context.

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

- `src/ai/` defines conversation storage, request handling, and reading-context assembly.
- `server/` hosts the same-origin streaming endpoint and provider adapters.
