"use client";
import { useEffect, useState } from "react";
import {
  trackerDate,
  daysSinceAdded,
  reportedDateLabel,
  daysSinceReportedDate,
  sortTrackerByAge,
  type AdGroupTrackerData,
} from "@/lib/ad-group-tracker";

export default function AdGroupTracker() {
  const [data, setData] = useState<AdGroupTrackerData | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [store, setStore] = useState("");
  const [account, setAccount] = useState("");
  const [email, setEmail] = useState("");
  const [daysSort, setDaysSort] = useState<"asc" | "desc" | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState("");
  async function syncTracker() {
    setRequesting(true);
    try {
      const res = await fetch("/api/ad-group-tracker", { method: "POST" });
      const result = await res.json();
      if (!res.ok)
        throw Error(result.error || "Tracker sync could not be requested.");
      setNotice(result.message);
      setData((old) => (old ? { ...old, syncRunning: true } : old));
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setRequesting(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const res = await fetch("/api/ad-group-tracker", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
          cache: "no-store",
        });
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        if (!res.ok) throw Error("Saved tracker data could not be loaded.");
        setData(await res.json());
        setError("");
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message);
      } finally {
        loading = false;
      }
    }
    load();
    const timer = setInterval(load, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  if (error && !data) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading saved ad group history…</p>;
  const filteredRows = data.rows.filter(
    (r) =>
      (!email || r.email === email) &&
      (!store || r.storeId === store) &&
      (!account || r.customerId === account) &&
      [
        r.store,
        r.account,
        r.customerId,
        r.email || "",
        r.campaign,
        r.campaignId,
        r.adGroupName || (!r.reportedAddedDate && r.statusAdGroupName) || "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const rows = daysSort
    ? sortTrackerByAge(filteredRows, daysSort)
    : filteredRows;
  const activeRows = rows.filter((r) => r.campaignStatus === "ENABLED");
  const otherRows = rows.filter((r) => r.campaignStatus !== "ENABLED");
  const emails = [
    ...new Set(
      data.accounts
        .map((a) => a.email)
        .filter((value): value is string => !!value),
    ),
  ].sort();
  const stores = [
    ...new Map(
      data.rows
        .filter((r) => !email || r.email === email)
        .map((r) => [r.storeId, r.store]),
    ).entries(),
  ];
  const paused = data.accounts.filter((a) => a.pauseReason);
  const failures = data.accounts.filter((a) => a.error);
  return (
    <section className="tracker-panel" aria-label="Ad Group Tracker">
      {error && (
        <p role="alert">
          {error} Showing previously loaded data; retrying automatically.
        </p>
      )}
      <p className="muted">
        Saved Google Ads history · Syncs daily at 9:00 AM IST · Dates in IST ·{" "}
        {daysSort
          ? `Days since added: ${daysSort === "asc" ? "fewest first" : "most first"}`
          : "Oldest verified date first"}
      </p>
      <p>
        Only new ad groups count, across all ad formats. ChangeEvent checks
        cover 30 days; one-time ChangeStatus backfills cover 90 days and can
        miss creations followed by edits. Sheet and ChangeStatus dates are
        labelled separately. Saved dates are retained. Performance Max asset
        groups are excluded.
      </p>
      <div className="tracker-filters">
        <label>
          Search
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaigns or ad groups"
          />
        </label>
        <label htmlFor="tracker-email">
          Email
          <select
            id="tracker-email"
            aria-label="Email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setStore("");
              setAccount("");
            }}
          >
            <option value="">All emails</option>
            {emails.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="tracker-store">
          Store
          <select
            id="tracker-store"
            aria-label="Store"
            value={store}
            onChange={(e) => setStore(e.target.value)}
          >
            <option value="">All stores</option>
            {stores.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="tracker-account">
          Ads Account
          <select
            id="tracker-account"
            aria-label="Ads Account"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          >
            <option value="">All accounts</option>
            {data.accounts
              .filter((a) => !email || a.email === email)
              .map((a) => (
                <option key={a.customerId} value={a.customerId}>
                  {a.account} · {a.customerId}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="tracker-status">
        <div>
          <strong>
            {data.rows.length} total campaigns ·{" "}
            {data.rows.filter((r) => r.createdAt).length} verified
            {data.rows.some((r) => !r.createdAt && r.reportedAddedDate) &&
              ` · ${data.rows.filter((r) => !r.createdAt && r.reportedAddedDate).length} sheet-reported`}
            {data.rows.some(
              (r) => !r.createdAt && !r.reportedAddedDate && r.statusAddedAt,
            ) &&
              ` · ${data.rows.filter((r) => !r.createdAt && !r.reportedAddedDate && r.statusAddedAt).length} ChangeStatus backfilled`}
          </strong>
          {data.syncRunning && (
            <p role="status">
              Tracker sync is running. Saved rows update as each account
              finishes.
            </p>
          )}
          {!!paused.length && (
            <p role="status">
              Automatic sync paused for {paused.length} accounts to preserve
              Google API allowance. An explicit sync can use the manual reserve,
              subject to the daily limit and cooldowns.
            </p>
          )}
          {!!failures.length && (
            <p role="status">
              {failures.length} accounts need attention. See account sync
              details below.
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
        </div>
        <button
          type="button"
          className="tracker-sync-button"
          onClick={syncTracker}
          disabled={requesting || data.syncRunning}
        >
          {requesting || data.syncRunning ? "Syncing tracker…" : "Sync tracker"}
        </button>
      </div>
      <div className="tracker-table-wrap">
        <table className="tracker-table" aria-label="Active campaigns">
          <thead>
            <tr>
              {[
                "Store",
                "Ads Account",
                "Campaign",
                "Last Ad Group Added",
                "Ad Group Name",
                "Days Since Added",
              ].map((h) => (
                <th
                  key={h}
                  scope="col"
                  aria-label={h === "Days Since Added" ? h : undefined}
                  aria-sort={
                    h === "Days Since Added"
                      ? daysSort === "asc"
                        ? "ascending"
                        : daysSort === "desc"
                          ? "descending"
                          : "none"
                      : undefined
                  }
                >
                  {h === "Days Since Added" ? (
                    <button
                      type="button"
                      className="tracker-sort-button"
                      onClick={() =>
                        setDaysSort((old) => (old === "asc" ? "desc" : "asc"))
                      }
                      title={`Sort ${daysSort === "asc" ? "descending" : "ascending"}`}
                    >
                      {h}
                      <span aria-hidden="true">
                        {daysSort === "asc"
                          ? "↑"
                          : daysSort === "desc"
                            ? "↓"
                            : "↕"}
                      </span>
                    </button>
                  ) : (
                    h
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {activeRows.map((r) => (
              <tr key={`${r.customerId}:${r.campaignId}`}>
                <td>{r.store}</td>
                <td>
                  {r.account}
                  {r.email && <small>{r.email}</small>}
                  <small>{r.customerId}</small>
                </td>
                <td>
                  {r.campaign}
                  <small>Campaign {r.campaignId}</small>
                </td>
                <td>
                  {r.createdAt ? (
                    <>
                      <time dateTime={r.createdAt}>
                        {trackerDate(r.createdAt)}
                      </time>
                      <small>Last verified creation</small>
                    </>
                  ) : r.reportedAddedDate ? (
                    <>
                      <time dateTime={r.reportedAddedDate}>
                        {reportedDateLabel(r.reportedAddedDate)}
                      </time>
                      <small>
                        <a
                          href={r.reportedSourceUrl || undefined}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Sheet-reported · Not API verified
                        </a>
                      </small>
                    </>
                  ) : r.statusAddedAt ? (
                    <>
                      <time dateTime={r.statusAddedAt}>
                        {trackerDate(r.statusAddedAt)}
                      </time>
                      <small
                        title={
                          r.statusBackfilledAt
                            ? `Backfilled ${trackerDate(r.statusBackfilledAt)}`
                            : undefined
                        }
                      >
                        ChangeStatus ADDED · Partial history
                      </small>
                    </>
                  ) : (
                    <strong className="tracker-unverified">Not verified</strong>
                  )}
                </td>
                <td>
                  {r.adGroupName ||
                    (!r.reportedAddedDate && r.statusAdGroupName) ||
                    "—"}
                </td>
                <td>
                  {r.createdAt
                    ? daysSinceAdded(r.createdAt)
                    : r.reportedAddedDate
                      ? daysSinceReportedDate(r.reportedAddedDate)
                      : r.statusAddedAt
                        ? daysSinceAdded(r.statusAddedAt)
                        : "—"}
                </td>
              </tr>
            ))}
            {!activeRows.length && (
              <tr>
                <td colSpan={6}>
                  {data.rows.length
                    ? "No active campaigns match these filters."
                    : "No saved campaigns yet. The background sync will populate this tracker."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <section
        className="tracker-inactive"
        aria-labelledby="inactive-campaigns-heading"
      >
        <h2 id="inactive-campaigns-heading">
          Inactive campaigns and unknown statuses
        </h2>
        <p className="muted">
          Only campaigns marked as enabled in the latest saved sync appear in
          the active tracker.
        </p>
        <div className="tracker-table-wrap">
          <table className="tracker-table">
            <thead>
              <tr>
                <th>Store</th>
                <th>Ads Account</th>
                <th>Campaign</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {otherRows.map((r) => (
                <tr key={`inactive:${r.customerId}:${r.campaignId}`}>
                  <td>{r.store}</td>
                  <td>
                    {r.account}
                    <small>{r.email}</small>
                    <small>{r.customerId}</small>
                  </td>
                  <td>
                    {r.campaign}
                    <small>Campaign {r.campaignId}</small>
                  </td>
                  <td>
                    {r.campaignStatus === "REMOVED"
                      ? "Removed"
                      : r.campaignStatus === "PAUSED"
                        ? "Paused"
                        : "Unknown"}
                  </td>
                </tr>
              ))}
              {!otherRows.length && (
                <tr>
                  <td colSpan={4}>No other campaigns match these filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <details className="tracker-sync">
        <summary>Last successful sync by account</summary>
        {data.accounts.length === 0 && <p>No eligible connected accounts.</p>}
        {data.accounts.map((a) => (
          <p key={a.customerId}>
            <strong>
              {a.store} ·{" "}
              {a.account === a.customerId
                ? a.customerId
                : `${a.account} (${a.customerId})`}
            </strong>
            :{" "}
            {a.lastSuccessAt
              ? trackerDate(a.lastSuccessAt)
              : "Awaiting first successful sync"}
            {a.pauseReason && (
              <span>
                {" "}
                · Paused
                {a.resumeAt ? ` · Retry after ${trackerDate(a.resumeAt)}` : ""}
              </span>
            )}
            {a.error && <span> · Refresh failed: {a.error}</span>}
          </p>
        ))}
      </details>
    </section>
  );
}
