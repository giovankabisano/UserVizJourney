# User Journey Visualization — Plan

Standalone web app that reconstructs a user's journey from **Jitsu tracker events**
(`jitsu_db.tracker_v2`), stitched by **`anonymousId`**.

**Single data source: `jitsu_db.tracker_v2`.** Grafana is out of scope — all needed data is
already in the Jitsu DB. (Grafana's jitsu presence is infra-only anyway: host/EKS metrics, no event bodies.)

## 1. What the data looks like (verified 2026-07-10)

Segment-spec events, read-only. **Two families in one collection:**

| Family | Example event | `anonymousId` | `userId` | `context` | Source |
|---|---|---|---|---|---|
| **Client / mobile** | `visit_page`, `element_click`, `screen`, `[External HTTP] …` | ✅ UUID (indexed) | ✅ | full device/os/app/geo | ework Android (analytics-kotlin) |
| **Backend / webapp** | `read_my_permission` | ❌ absent | ✅ | empty | esuite web/backend |

### Observed event types (sampled 2026-07-10)

| `event` / `type` | Family | Carries | Meaning |
|---|---|---|---|
| `visit_page` (track) | client | `activity_name`, `fragment`, `requestId` | screen/page nav (e.g. OutletVisit→Checkin, Leaderboard, Home) |
| `element_click` (track) | client | `name` (button id), `employee_id`, `user_name`, `sso_id`, `ads_id`, `external_code`, device model | UI tap (e.g. `button_lihat_rincian_biaya_produk_dikeranjang`) |
| `screen` (type=`screen`) | client | context only, empty `properties` | raw screen view |
| `[External HTTP] … TokenDecode` (track) | client-tagged | `service_owner[]`, empty context | internal service call trace |
| `read_my_permission` (track) | backend | `client_id`, `product_code`, `permissions[]`, `persona_id`, internal `requestIp` | authz check on backend |

Products seen: `ework`, `emitra-v2`, `esuite`. Clients: `ework-mobileapp`, `emitra-mobileapp`, `company-webapp-saas`. App builds: ework Android 1.38/1.40/1.41.

### Example documents (real, trimmed)

Client — page visit (ework SFA outlet checkin):
```json
{ "event": "visit_page", "type": "track",
  "anonymousId": "11111111-1111-1111-1111-111111111111",
  "userId": "aaaaaaaaaaaaaaaaaaaaaaaa",
  "properties": { "activity_name": "OutletVisitActivity", "fragment": "CheckinConfirmationFragment",
                  "requestId": "44444444-4444-4444-4444-444444444444" },
  "context": { "app": {"name":"ework","version":"1.38.0","build":"126","namespace":"id.edot.ework"},
               "device": {"manufacturer":"samsung","model":"SM-A175F","type":"android"},
               "os": {"name":"Android","version":"16"} },
  "timestamp": "2026-07-10T14:10:02.083Z" }
```

Client — button click (rich identity props):
```json
{ "event": "element_click", "type": "track",
  "anonymousId": "22222222-2222-2222-2222-222222222222",
  "userId": "cccccccccccccccccccccccc",
  "properties": { "name": "button_lihat_rincian_biaya_produk_dikeranjang",
                  "user_name": "SALESMAN NAME", "employee_id": "1000000000",
                  "employee_number": "EMP-0000000", "sso_id": "90000002",
                  "external_code": "157874", "ads_id": "dddddddd…", "manufacturer": "INFINIX" },
  "context": { "app": {"name":"ework","version":"1.40.0","build":"131"},
               "device": {"model":"Infinix X6880","type":"android"}, "os": {"version":"15"} },
  "timestamp": "2026-07-10T09:12:37.994Z" }
```

Client — raw screen view (`type:"screen"`, no `event`):
```json
{ "type": "screen", "anonymousId": "33333333-3333-3333-3333-333333333333",
  "userId": "bbbbbbbbbbbbbbbbbbbbbbbb", "properties": {},
  "context": { "app": {"name":"ework","version":"1.38.0"},
               "device": {"manufacturer":"Xiaomi","model":"21061119AG"}, "os": {"version":"13"} },
  "timestamp": "2026-07-10T09:12:38.642Z" }
```

Backend — authz check (no `anonymousId`, keyed by `userId`, internal IP):
```json
{ "event": "read_my_permission", "type": "track", "userId": "90000003",
  "properties": { "client_id": "ework-mobileapp", "product_code": "ework", "company_id": "4000000",
                  "persona_id": "90000004",
                  "permissions": ["esuite-ework:get:ework_v1_order@user:90000003"] },
  "requestIp": "10.0.0.2", "timestamp": "2026-07-10T09:12:40.149912904Z" }
```

Key fields:
- `anonymousId` (String, UUID) — device/session id. **Only on client events.** Primary stitch key.
- `userId` (String) — logged-in id. On **both** families → bridge to pull backend events that lack anonymousId.
- `event` (String), `type` (`track`), `timestamp` (String ISO), `_timestamp` (Date — use for time filters).
- `properties.*` — `product_code`, `company_id`, `client_id`, `persona_id`, `employee_id`,
  `user_name`, `activity_name`, `fragment`, `requestId`, `permissions[]`.
- `context.*` — `app{name,version,build}`, `device{id,manufacturer,model,type}`, `os`, `screen`,
  `network`, `locale`, `timezone`, `geo`, `userAgent`, `ip`.

Indexes (query-relevant):
- `anonymousId_1__timestamp_1` — ✅ fast journey-by-anonymousId + time sort. **Core query path.**
- `event_1_userId_1__timestamp_1_properties.username_1` — userId+event timelines (bridge path).
- `_timestamp_1_properties.product_code_1_userId_1_event_1`, `evt_prod_ts`, `prod_ts`, `event_1`.

⚠️ **Perf caveat:** DB on internal host (`10.0.0.1`, VPN). Wide unbounded range scans time out
("server monitor timeout"). Every query MUST use an indexed prefix (`anonymousId` or `_timestamp`
short window) + `limit` + `maxTimeMS`.

## 2. Stitching model  (verified end-to-end 2026-07-10)

`anonymousId` is the primary key. Widening to backend events needs an **id-space bridge**:

> ⚠️ **Two id spaces.** Client events set `userId` = Mongo **ObjectId** (mobile user _id, e.g.
> `aaaaaaaaaaaaaaaaaaaaaaaa`). Backend `read_my_permission` events set `userId` = **numeric SSO id**
> (e.g. `90000001`). They do **not** match. The numeric id lives on the client in
> `properties.sso_id`. **Bridge = client `properties.sso_id` → backend `userId`** (plus ObjectId as
> fallback). Verified: anon `11111111…` → sso `90000001` → 15 backend `read_my_permission` rows in the
> same session window.

> ⚠️ **No standalone `userId` index.** A backend-by-userId query degrades to a `_timestamp` range scan,
> and `read_my_permission` fires for *all* users constantly → a full-day scan times out (the
> "server monitor timeout"). **Fix:** fetch backend events **per client session window** (each is
> seconds-long), dedupe across padded windows. Brought widen from 30s+timeout → ~6s.

```
anonymousId ──▶ client events (device journey; index anonymousId_1__timestamp_1; ~0.2s)
     │
     └─ collect properties.sso_id (+ userId) ──▶ bridge ids
                                                    │  per client-session window only
                                                    ▼
                                          backend events (read_my_permission …)
```

Journey build for a given `anonymousId`:
1. `{anonymousId, _timestamp:{$gte,$lte}}` sort `_timestamp` → client stream (core index).
2. `bridgeIds` = union of `properties.sso_id` + `userId` from step 1.
3. Split client events into **activity windows** (30-min gap) — internal only, to bound the backend
   scan. For **each** window (± pad) query `{userId:{$in:bridgeIds}, _timestamp:window}`; dedupe by `_id`.
4. Merge time-ordered → **flat** family-tagged timeline (no session grouping in UI).

**Family classification** (`jitsu-repo.ts::classify`): labels starting `[gRPC]` or `[External HTTP]`
are **backend** even though they carry an `anonymousId` (they are server-side call traces); everything
else is `client` if it has `anonymousId`, else `backend`.

**Display:** flat timeline; **consecutive duplicate** events (same label + same detail line) collapse
into one row with a `×N` count (`components/timeline.tsx::groupConsecutive`).

Implemented in `src/lib/journey.ts` (`buildJourney`) + `src/lib/jitsu-repo.ts` (`bridgeIds`, `classify`).

## 3. Architecture — standalone web app

- **Stack:** Next.js (App Router) + TypeScript (matches company-platform/hermes conventions).
- **Backend (API routes):**
  - `JitsuRepo` — read-only `mongodb` driver → `tracker_v2`. Methods: `byAnonymousId`,
    `linkedUserIds`, `byUserId`, `eventCatalog` (bounded). Enforce index-prefix + limit + maxTimeMS.
  - `JourneyService` — orchestrates stitch (steps 1–4), sessionization, timeline merge.
- **Frontend views:**
  - Input: `anonymousId` + date range + event/product filters (userId-widen toggle).
  - (a) vertical **journey timeline**, family-colored (client vs backend), with event + context.
  - (b) **session** grouping (gap-based split).
  - (c) **funnel** for a chosen event sequence.
  - (d) **device/geo/app context** panel + event-type breakdown.
  - Follow `dataviz` skill for palette/chart system.
- **Secrets:** Mongo conn string in server-side env only (never client bundle). Access read-only.

## 4. Phases

1. ✅ **Scaffold** Next.js app in `user-journey-viz/`, env config, Mongo health check (`/api/health`).
2. ✅ **JitsuRepo** + bounded queries; `byAnonymousId` verified vs live `11111111…` (~0.2s, 68 events).
3. ✅ **JourneyService** — sso_id bridge + per-session backend fetch + sessionization + `/api/journey`.
4. ✅ **UI** — anonymousId + day + widen toggle, stat tiles, family-colored session timeline. Verified in browser.
5. ⏳ **Event catalog** — short-window aggregations (off-peak) → event types per product → filters/funnels.
6. ⏳ **Harden** — pagination, server-side caching, funnel/breakdown views, auth for shared hosting.

## 4b. Reverse lookup — userId → anonymousId

You may only know a `userId`, not an `anonymousId`. Client events carry both `anonymousId` and
`userId`(ObjectId), plus the numeric SSO in `properties.sso_id`. So:

- **Resolve:** match anonymousId-bearing events where `userId == X` **OR** `properties.sso_id == X`
  (covers both id spaces), group by `anonymousId`. `resolveAnonymousIds()` in `jitsu-repo.ts`.
- **1 userId → many anonymousIds** (reinstall / logout / new session). Verified: `90000001` → 2 in one day.
- **User mode merges all** resolved anonymousIds into one journey (each event keeps its origin anonymousId).

**Pagination is count-based** (no time windows): events ordered `_timestamp: -1` (newest first),
fetched via `skip`/`limit`. UI: page-size input (default 100) + "Load more" that fetches the next
`limit` at the running `offset` and appends (dedupe by `_id`, union ids). `buildPage()` in `journey.ts`.

**Family filter** (`All / Client / Backend`) is a **client-side hide/show** over the loaded page
(instant, no refetch). The query always fetches `all`. Boundary matches `classify()`: bracket-labelled
events (`[gRPC]/[HTTP]/…`) carry an anonymousId but are BACKEND; only
`visit_page/element_click/screen/identify` are client. (The API still accepts a `family` param and can
filter server-side — `buildPage` supports it — but the UI uses `all` + client-side toggle.)

Query design — **every branch must be indexed** (else it collscans from "now" backward across the
whole collection and times out):
- client events → `anonymousId_1__timestamp_1` (the `event` regex is an in-memory residual).
- backend `read_my_permission` → `event_1_userId_1__timestamp_1` (keyed by numeric SSO userId).

⚠️ **User-mode discovery is still unindexed.** To learn a userId's anonymousIds we sample recent
events matching `userId`/`properties.sso_id` (unindexed) — this early-terminates only if the user is
among the globally-recent events. For a user idle since yesterday it scans everything → **504**
(handled with guidance). **anonymousId mode is fully indexed and fast.**

**Recommended fix (needs DB owner — this is read-only):**
```js
db.tracker_v2.createIndex({ "properties.sso_id": 1, "_timestamp": 1 })
db.tracker_v2.createIndex({ "userId": 1, "_timestamp": 1 })
```
Then reverse lookup is an index seek → whole day instant, pagination no longer required.

## 4c. Funnel analysis (`/funnel`, `lib/funnel.ts`)

Population funnel over `anonymousId`: unique users completing ordered steps, + conversion & drop-off.

- **Step = event + detail** via a canonical `stepKey`: `visit_page|<activity>|<fragment>`,
  `element_click|<name>`, `screen`, else raw `event` (`read_my_permission`, `[gRPC] …`).
- **Catalog** (`GET /api/funnel`): FULL distinct stepKeys + user counts for a window (group-by-stepKey
  is light — no per-user sort). The **frontend caches** the catalog: "Renew steps" scans the whole day
  in 1-hour chunks, unions the results, tags each C(lient)/B(ackend), and stores in `localStorage`
  (steps rarely change → scan once, reuse). Filter by family + search when picking.
- **Funnel** (`POST /api/funnel`): `$match` the **exact** step events (narrow, indexed) in the window →
  `$sort {anonymousId,_timestamp}` → `$group` per user → `$reduce` computes furthest **in-order** step
  (longest ordered subsequence) → histogram → cumulative per step. In-order, gaps allowed.
- Verified: absensi flow (1h) → button_absensi 551 → Clock 364 (66%) → Camera 224 (41%) → absen_masuk 34 (6%).

⚠️ **Bounded window required.** No compound index serves arbitrary step-events by anonymousId, so it
scans the window; a full day times out and an ordered funnel **can't** be chunked/paginated (cross-window
ordering breaks). UI uses From + Window(hours), default 3h.

## 4d. Check journey (`checkJourney`, `POST /api/journey/check`)

"Did user/device X ever do sequence A→B→C?" — a funnel for ONE entity.
- Resolve target: anon mode → `[value]`; user mode → `discoverIdentity` (anonIds + bridge).
- Fetch that entity's step-events (client by `anonymousId` index; backend by `event+userId` index),
  sort by time, walk `stepKeys` in order recording the first timestamp each step matched after the
  previous → `reached`, `completed`, per-step `matchedAt`.
- Scoped to one entity → indexed → checks **all-time** cheaply (no window needed).
- UI: collapsible panel on the Journey tab; step picker reads the cached funnel catalog (localStorage).

## 5. Decisions (settled)
1. **No session split** in the UI — single flat timeline. (30-min gap kept internally only, to bound
   the backend query.) Consecutive duplicate events are grouped with a `×N` count.
2. **Hosting:** local (dev) — app lives in `user-journey-viz/` in this workspace.
3. **Default window:** today.
4. **`[gRPC]` / `[External HTTP]` events = backend** family (not client), regardless of anonymousId.
