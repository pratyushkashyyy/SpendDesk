import { dateInZone } from "./reporting";
export type AdGroupCreation = {
  customerId: string;
  campaignId: string;
  createdAt: string;
  adGroupName: string;
  eventId: string;
};

// The event resource embeds an absolute Unix timestamp in microseconds. Avoid
// interpreting Google's account-local change_date_time in the server timezone.
export function adGroupCreations(
  customerId: string,
  rows: any[],
): AdGroupCreation[] {
  const latest = new Map<string, AdGroupCreation>();
  for (const row of rows) {
    const e = row.changeEvent;
    if (
      e?.changeResourceType !== "AD_GROUP" ||
      e.resourceChangeOperation !== "CREATE"
    )
      continue;
    const resource = e.resourceName?.match(
      /^customers\/(\d+)\/changeEvents\/(\d+)~\d+~\d+$/,
    );
    const group = e.changeResourceName?.match(
      /^customers\/(\d+)\/adGroups\/(\d+)$/,
    );
    const adGroup = e.newResource?.adGroup;
    const campaign = (e.campaign || adGroup?.campaign)?.match(
      /^customers\/(\d+)\/campaigns\/(\d+)$/,
    );
    if (
      !resource ||
      !group ||
      !campaign ||
      [resource[1], group[1], campaign[1]].some((id) => id !== customerId) ||
      !adGroup?.name
    )
      continue;
    const at = new Date(Number(BigInt(resource[2]) / BigInt(1000)));
    if (!Number.isFinite(at.getTime())) continue;
    const event = {
      customerId,
      campaignId: campaign[2],
      createdAt: at.toISOString(),
      adGroupName: adGroup.name,
      eventId: e.resourceName,
    };
    const previous = latest.get(event.campaignId);
    if (
      !previous ||
      event.createdAt > previous.createdAt ||
      (event.createdAt === previous.createdAt &&
        event.eventId > previous.eventId)
    )
      latest.set(event.campaignId, event);
  }
  return [...latest.values()];
}

export function excludedTrackerAccount(...names: string[]) {
  return names.some((name) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .includes("trustsbox"),
  );
}

export type AdGroupTrackerRow = {
  storeId: string;
  store: string;
  customerId: string;
  account: string;
  email?: string;
  campaignId: string;
  campaign: string;
  campaignStatus?: "ENABLED" | "PAUSED" | "REMOVED" | "UNKNOWN";
  createdAt: string | null;
  reportedAddedDate?: string | null;
  reportedSourceUrl?: string | null;
  statusAddedAt?: string | null;
  statusAdGroupName?: string | null;
  statusBackfilledAt?: string | null;
  adGroupName: string | null;
  lastSuccessAt: string | null;
  error: string | null;
};
export type AdGroupTrackerData = {
  syncRunning?: boolean;
  rows: AdGroupTrackerRow[];
  accounts: {
    store: string;
    customerId: string;
    account: string;
    email?: string;
    lastSuccessAt: string | null;
    error: string | null;
    pauseReason?: "background" | "exhausted" | "cooldown" | null;
    resumeAt?: string | null;
  }[];
};
export function trackerDate(at: string) {
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(at)) + " IST"
  );
}
export function daysSinceAdded(at: string, now = Date.now()) {
  return Math.max(0, Math.floor((now - Date.parse(at)) / 86400000));
}

export function reportedDateLabel(day: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    dateStyle: "medium",
  }).format(new Date(day + "T00:00:00Z"));
}
export function daysSinceReportedDate(day: string, now = Date.now()) {
  return Math.max(
    0,
    Math.floor(
      (Date.parse(dateInZone("Asia/Kolkata", 0, new Date(now))) -
        Date.parse(day)) /
        86400000,
    ),
  );
}

export function trackerAgeDays(
  row: AdGroupTrackerRow,
  now = Date.now(),
): number | null {
  return row.createdAt
    ? daysSinceAdded(row.createdAt, now)
    : row.reportedAddedDate
      ? daysSinceReportedDate(row.reportedAddedDate, now)
      : row.statusAddedAt
        ? daysSinceAdded(row.statusAddedAt, now)
        : null;
}
export function sortTrackerByAge(
  rows: AdGroupTrackerRow[],
  direction: "asc" | "desc",
  now = Date.now(),
) {
  return [...rows].sort((a, b) => {
    const left = trackerAgeDays(a, now),
      right = trackerAgeDays(b, now);
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return direction === "asc" ? left - right : right - left;
  });
}
