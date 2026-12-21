# Ad Group Tracker and shared Redis cache

## Tracker behavior

The dedicated `/ad-group-tracker` page is available in desktop and mobile navigation. It displays one saved row per Google Ads customer ID and campaign ID across connected, store-mapped accounts, excluding Trustsbox. Duplicate campaign names remain distinct across accounts and campaign IDs.

Columns are Store, Ads Account, Campaign, Last Ad Group Added, Ad Group Name, and Days Since Added. Dates display in IST. Search matches campaigns, account/store identifiers, login emails, and displayed ad group names. Store, account, and connected-email filters combine with search. Clicking Days Since Added toggles ascending/descending numeric sorting; unknown dates stay last. The initial order remains oldest verified date first.

The regular background worker reads Google Ads `ChangeEvent` records with resource type `AD_GROUP` and operation `CREATE`. Any new ad group counts regardless of format. Edits, renames, status changes, individual ads, assets, and Performance Max asset groups do not count. Verified timestamps and names are stored monotonically in PostgreSQL; replay, overlap, provider errors, quota deferrals, and incomplete responses cannot erase or regress saved dates. The page reads saved data and does not call Google Ads on load.

Google limits ChangeEvent queries to the past 30 days. A campaign without creation evidence displays Not verified; dates are never inferred from impressions or campaign names. Saved creation dates remain available after the API lookback expires. Account details show successful sync times and typed quota pauses separately from failures. An explicit, authenticated tracker sync can use the existing manual reserve while respecting hard limits and cooldowns.

## Optional historical sources

`POST /api/ad-group-tracker/import-sheet` supports a dry run and imports a supplied Google Sheet CSV. It matches only unique campaign names after whitespace normalization and binds writes to customer/campaign IDs. Ambiguous, unmatched, invalid, and future-dated rows are skipped. Dates retain date-only precision, source-cell links, and an import audit record. Imports are idempotent and cannot overwrite verified timestamps or names. The page labels fallback dates Sheet-reported · Not API verified. The source Sheet is never modified.

`POST /api/ad-group-tracker/backfill-status` supports an explicit, per-account ChangeStatus backfill and dry run. It accepts only `AD_GROUP` + `ADDED` evidence within the available 90-day window and fills empty dates. Edits/removals, child resources, assets, and cross-customer references are rejected. Account-local timestamps, including fractional seconds, are converted using the account's IANA timezone; ambiguous/nonexistent DST times are rejected. Results are saved separately and labelled ChangeStatus ADDED · Partial history. This is not an all-time archive: later edits may hide earlier additions. It never runs automatically on page load or through the normal scheduled tracker refresh.

All write endpoints require owner authentication and the expected request origin. They share the tracker lock and preserve verified data and existing fallback dates.

## Shared Redis read cache

Set `REDIS_URL` on the dashboard and both scheduled workers, using the private Redis reference when hosted on Railway. Redis is optional: unavailable or absent Redis falls back to PostgreSQL with bounded connection/command timeouts and a retry cooldown.

Cached read paths cover:

- Tracker data and metadata.
- Overview reports, connection health, budget history, and comparison snapshots.
- Saved daily/range reports and order charts.
- Product/campaign snapshots and manual links.
- Export input data, job lists, and ready downloads.
- Saved Google-account discovery and store mappings.
- MCP store, report, product, and history reads.

PostgreSQL remains authoritative for durable writes, credentials/authentication, OAuth, quota enforcement, sync/job locks, and refresh progress. Explicit provider refreshes fetch current provider data. Derived live/freshness status is recomputed, and reserved/transactional reads bypass Redis to see their own writes. Cache serialization preserves PostgreSQL Dates, date strings, nulls, zeroes, and missing snapshots. Credentials are not cached.

The cache has a 60-second TTL and database-revision keys. Migration 016 invalidates tracker reads through database triggers. Migration 017 queues one app-wide invalidation per writing transaction and updates its shared version at commit. This avoids publishing keys for uncommitted data or holding a cache-counter lock throughout business writes. Updates by other processes and existing workers invalidate cached reads. Deleted exports are no longer available through the changed version. Running tracker locks are read live, including on cache hits.

Authenticated `GET /api/cache/health` reports Redis connectivity. Read APIs expose `X-Tracker-Cache` or `X-SpendDesk-Cache` for diagnostics. HTTP responses remain `Cache-Control: no-store`. Scheduled workers close their Redis client on exit, so cache connections do not keep cron jobs alive.

## Migrations and validation

Run `npm run db:migrate` before starting the updated application/workers. Relevant migrations are 012–017: tracker tables, quota status, reported Sheet dates, optional ChangeStatus evidence, tracker cache revision, and app-wide read-cache revision.

Validation completed with 75 unit tests, eight PostgreSQL/Redis integration tests, nine browser tests with Redis enabled, TypeScript, the production webpack build, and diff checks. Coverage includes creation-only updates, identity separation, failure/replay retention, source precision, IST/DST conversion, filters/sorting, cache hits/TTL/corrupt values, database invalidation, rollback/read-your-own-writes, concurrent writers, export deletion, Redis outage fallback, and clean worker exits.

To exercise the Redis integration paths locally, run an isolated Redis instance on `127.0.0.1:16379`, start the existing local PostgreSQL runtime, and use:

```sh
npm test
REDIS_TEST_URL=redis://127.0.0.1:16379 npm run test:integration
REDIS_TEST_URL=redis://127.0.0.1:16379 npm run test:browser
npm run typecheck
npm run build -- --webpack
```

Generated screenshots, exports, source snapshots, credentials, and private operational receipts are excluded from Git. The existing Campaigns table and Google Sheet are unchanged by tracker operations. Google Ads calls are read-only.

References: [Google ChangeEvent](https://developers.google.com/google-ads/api/docs/change-event), [Google ChangeStatus](https://developers.google.com/google-ads/api/docs/change-status).
