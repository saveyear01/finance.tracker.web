# Finance Tracker (web, Supabase branch)

The app with Supabase as its only backend. There is no FastAPI server here, and it works offline.

## How it fits together

- **The rules** live in one place, `supabase/functions/api/engine/`: plain TypeScript, no
  database and no network. The Edge Function runs them online; the browser runs the same files
  offline (imported as `@engine`). Change a rule there and both change, then **deploy the
  function**, or the two will disagree.
- **`supabase/functions/api/`** is the only way to the data. It checks the sign-in token, loads
  the household, runs the rules and writes the result in one transaction. Row level security is
  on with no policies, so no table can be read with the public key.
- **`src/lib/offline/`** keeps a copy of the household in IndexedDB and a queue of changes.
  Screens read the copy. A change goes to the server first; with no connection it is queued and
  sent later under the same id, so it is never made twice. One the server refuses waits under
  "needs attention" (`src/features/sync`) to be retried or discarded.
- **Sign-in** is Supabase Auth. Signing in and changing a password need a connection.

## Run it

Copy `.env.example` to `.env.local`, fill it in, then `npm run dev`. The service worker, which
loads the app itself offline, only exists in a build: `npm run build && npm run preview`.

## Add someone

Create their account in the dashboard (Authentication → Add user), then in the SQL editor:

    select private.add_member('ada@example.com', 'Ada', 'Lovelace');

An account without this step can sign in to nothing.

## Deploy the backend

    supabase login
    supabase link --project-ref <project ref>
    supabase db push
    supabase functions deploy api

## Test

Local Postgres only; none of these touch the real project.

- `supabase/tests/run.sh`: the FastAPI project's own test suite, run against this backend.
  Needs `../api` and its Python environment.
- `supabase/tests/sync.sh`: offline changes, lost answers, refusals, two devices.
- `supabase/tests/local.ts`: a stand-in for Supabase, to try the app by hand.
