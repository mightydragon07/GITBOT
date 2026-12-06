# The Veritas Engine

A gradebook for recording student results, tracking class performance and printing student reports.

- Students with results in several subjects, pass/fail and letter grades worked out from scores
- Class statistics (mean, median, standard deviation, pass rate, top performer), overall or per subject
- Grade distribution and subject-average charts, each with a table view
- Sorting, search, filters, pagination, bulk select and delete with undo
- CSV import (with a preview and row-level errors) and CSV export; JSON backup and restore
- Printable report card for each student
- Editable pass mark, grade bands and subjects; light, dark or system theme
- Works offline in the browser; optional cloud sync across devices with Supabase

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (statistics, grading, CSV, migration)
npm run build      # type-check + production build in dist/
```

TypeScript with Vite and no UI framework. Code layout:

| Path | What's there |
|---|---|
| `src/types.ts` | Data model |
| `src/grading.ts`, `src/stats.ts` | Grading rules and statistics (pure functions) |
| `src/csv.ts`, `src/migrate.ts` | CSV import/export; loading and upgrading saved data |
| `src/store.ts` | App state, actions, saving and sync status |
| `src/storage/` | Browser storage and the optional Supabase sync |
| `src/ui/` | Table, charts, dialogs, forms, toasts, motion helpers |
| `src/styles/` | Design tokens, components, layout, print |

## Data

By default, data is stored in the browser's `localStorage` under the key `veritas:db:v3`. Open tabs stay in step with each other. Use **Settings → Download backup** to keep a copy or move data to another device.

Data from the previous version (`nexus_students`) is upgraded automatically the first time the app loads. The old data is left in place.

## Deploy (Vercel)

`vercel.json` sets the build command to `npm run build` and the output folder to `dist`. Push and Vercel builds it.

## Optional: cloud sync with Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. In the SQL editor, run:

   ```sql
   create table public.veritas_documents (
     user_id uuid primary key default auth.uid() references auth.users on delete cascade,
     data jsonb not null,
     updated_at timestamptz not null default now()
   );
   alter table public.veritas_documents enable row level security;
   create policy "Users manage their own gradebook"
     on public.veritas_documents for all
     using (auth.uid() = user_id) with check (auth.uid() = user_id);
   ```

3. Under **Authentication → URL configuration**, add your site URL (for example `https://gitbot-br4n.vercel.app`) to the redirect URLs.
4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel's environment variables, or in `.env.local` for local development (see `.env.example`). Then redeploy.

Users can then sign in from **Settings → Cloud sync** with a link sent by email. Each user's gradebook is stored as one row, which row-level security restricts to that user. When a user signs in, the newer of the local and cloud copies is kept, and later changes sync automatically. The status pill in the header shows the real sync state.
