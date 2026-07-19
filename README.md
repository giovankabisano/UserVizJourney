# User Journey Viz

Local web tool to reconstruct a user journey from Jitsu `jitsu_db.tracker_v2`, stitched by
`anonymousId`. See [PLAN.md](./PLAN.md) for the data model and design.

## Run

```sh
cd user-journey-viz
npm install
npm run dev                  # http://localhost:4010
```

**Connect page** (first screen): paste the Jitsu MongoDB URI (read-only), keep db `jitsu_db` /
collection `tracker_v2`, click **Connect**. The URI is held in server memory only — never written to
disk, never sent to the browser. VPN must be on. Use **change** in the status bar to reconnect.

Optional: set `MONGODB_URI` (+ `JITSU_DB`, `JITSU_COLLECTION`) in `.env.local` to auto-connect and
skip the Connect page (see `.env.example`).

Then enter an `anonymousId` (e.g. `11111111-1111-1111-1111-111111111111`) and Build journey.

Events are **newest-first** and count-paginated: set **Per page** (default 100) and click **Load more**
to fetch the next batch (appended). No time filter.

**Check journey** (panel under the search box): pick an ordered sequence of steps (from the cached
funnel catalog) and check whether the current anonymousId/userId did them **in order** — ✅/❌ with the
timestamp each step happened. Scoped to one entity (anonymousId indexed) so it checks **all-time**, fast.
Build the step catalog once on the Funnel tab (Renew steps).

**Show All / Client / Backend** is a client-side hide/show over the loaded events (instant, no refetch).
Client = `visit_page/element_click/screen/identify`; Backend = bracket calls (`[gRPC]/[HTTP]/[RMQ]/…`) +
`read_my_permission`. Note: backend events dominate recent activity, so Client may show few until you
**Load more**; the Client/Backend tile shows the true split of what's loaded.

**Lookup by userId:** toggle to `userId` (accepts ObjectId or numeric SSO). Its anonymousIds are
discovered and **merged** into one journey. userId is unindexed → discovery only works when the user
is recently active; otherwise it times out (504). Add the index (below) to make it reliable.
See [PLAN.md](./PLAN.md#4b-reverse-lookup--userid--anonymousid).

## How it stitches

- **Client events** — keyed by `anonymousId` (indexed → fast).
- **Backend events** (`read_my_permission`, `[gRPC] …`, `[External HTTP] …`) — keyed by numeric SSO
  `userId`, bridged from the client's `properties.sso_id`, fetched **per activity window** (backend
  has no `userId` index, so a full-day scan times out). `[gRPC]`/`[External HTTP]` are tagged backend
  even when they carry an `anonymousId`.
- Rendered as a **flat timeline**; consecutive duplicate events collapse into one row with a `×N` count.

## Funnel analysis (`/funnel`)

Population funnel: how many **unique anonymousIds** complete an ordered sequence of steps, with
conversion % and drop-off (Mixpanel-style).

1. **Renew steps** (once — steps rarely change): pick a day → the browser scans the full day in
   1-hour chunks and **caches** the distinct step catalog in `localStorage`. Each step is tagged
   **C**lient / **B**ackend. Filter by family + search to find steps.
2. Click steps to add (from the cached catalog), reorder with ↑/↓.
3. Set the funnel **From** time + **Window (hours)** (keep small, ≈1–3h — see note) and **Run funnel**.
4. Result: per-step unique users, % of step 1, % of previous, users dropped.

The catalog persists across reloads; hit **Renew steps** only when new events ship. Times use your
**local** timezone (data `_timestamp` is UTC).

How it works: one Mongo aggregate matches only the exact step events in the window, groups by
anonymousId, and a `$reduce` computes each user's furthest **in-order** step; then a histogram →
cumulative per step. Steps may be non-adjacent (other events allowed between) but must be in order.

⚠️ **Window must be small.** userId/anonymousId sequences aren't served by a compound index, so the
funnel scans the window; a full day times out on the current cluster, and an ordered funnel **can't**
be paginated (cross-window ordering would break). 1–3h is reliable.

## API

- `GET /api/connect` → `{ connected, db?, collection? }` (auto-connects from env if set)
- `POST /api/connect` `{ uri, db?, collection? }` → connects (server memory only)
- `GET /api/journey?mode=anon|user&value=<id>&limit=100&offset=0&family=all|client|backend` → `JourneyResult`
- `GET /api/funnel?from&to` → step catalog · `POST /api/funnel` `{ steps[], from?, to? }` → funnel result

## Layout

```
src/lib/mongo.ts        read-only cached MongoClient (secondaryPreferred, fail-fast, maxTimeMS)
src/lib/jitsu-repo.ts   byAnonymousId, byUserIds, bridgeIds, ping
src/lib/journey.ts      buildJourney + sessionize (30-min gap)
src/app/api/*           health + journey routes
src/app/page.tsx        UI (form + results)
src/components/timeline.tsx  tiles, bridge chips, session timeline
```

## Notes / next

- DB is slow over VPN — all queries are index-bounded + `maxTimeMS` (`QUERY_MAX_TIME_MS`, default 15s).
- TODO: event catalog (filters/funnels), pagination, caching, auth if shared. See PLAN §4.
- MongoDB access is **read-only**.
