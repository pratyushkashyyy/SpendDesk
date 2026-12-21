import { dateInZone, validDate } from "./reporting";

export function trackerStatusQuery(timezone: string, now = new Date()) {
  return `SELECT change_status.resource_name, change_status.resource_type,
    change_status.resource_status, change_status.last_change_date_time,
    change_status.campaign, change_status.ad_group, ad_group.name
    FROM change_status
    WHERE change_status.last_change_date_time >= '${dateInZone(timezone, -89, now)}'
    AND change_status.last_change_date_time < '${dateInZone(timezone, 1, now)}'
    AND change_status.resource_type = 'AD_GROUP'
    AND change_status.resource_status = 'ADDED'
    ORDER BY change_status.last_change_date_time DESC LIMIT 10000`;
}

// Google returns account-local wall time without an offset. Resolve it using
// that account's IANA timezone; reject ambiguous/nonexistent DST wall times.
export function accountTimeToUtc(value: string, timezone: string) {
  const match = value.match(
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/,
  );
  if (
    !match ||
    !validDate(match[1]) ||
    +match[2] > 23 ||
    +match[3] > 59 ||
    +match[4] > 59
  )
    return null;
  const wall = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const wallAt = (at: number) => {
    const parts = formatter.formatToParts(at);
    const p = (type: string) => parts.find((v) => v.type === type)!.value;
    return Date.parse(
      `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}:${p("second")}Z`,
    );
  };
  const offsets = new Set(
    [-36, 0, 36].map((h) => {
      const at = wall + h * 3600000;
      return wallAt(at) - at;
    }),
  );
  const candidates = [...offsets]
    .map((offset) => wall - offset)
    .filter((at) => wallAt(at) === wall);
  const milliseconds = Number((match[5] || "").padEnd(3, "0").slice(0, 3));
  return candidates.length === 1
    ? new Date(candidates[0] + milliseconds).toISOString()
    : null;
}

export type StatusCreation = {
  campaignId: string;
  adGroupId: string;
  addedAt: string;
  adGroupName: string | null;
  evidenceId: string;
};
export function statusAdGroupAdditions(
  customerId: string,
  timezone: string,
  rows: any[],
  now = Date.now(),
) {
  const latest = new Map<string, StatusCreation>();
  let ignored = 0;
  for (const row of rows) {
    const status = row.changeStatus;
    const group = status?.adGroup?.match(/^customers\/(\d+)\/adGroups\/(\d+)$/);
    const campaign = status?.campaign?.match(
      /^customers\/(\d+)\/campaigns\/(\d+)$/,
    );
    const evidence = status?.resourceName?.match(
      /^customers\/(\d+)\/changeStatus\/[^/]+$/,
    );
    if (
      status?.resourceType !== "AD_GROUP" ||
      status.resourceStatus !== "ADDED" ||
      !group ||
      !campaign ||
      !evidence ||
      [group[1], campaign[1], evidence[1]].some((id) => id !== customerId)
    ) {
      ignored++;
      continue;
    }
    const addedAt =
      typeof status.lastChangeDateTime === "string"
        ? accountTimeToUtc(status.lastChangeDateTime, timezone)
        : null;
    if (
      !addedAt ||
      Date.parse(addedAt) > now ||
      Date.parse(addedAt) < now - 90 * 86400000
    ) {
      ignored++;
      continue;
    }
    const creation = {
      campaignId: campaign[2],
      adGroupId: group[2],
      addedAt,
      adGroupName:
        typeof row.adGroup?.name === "string" ? row.adGroup.name : null,
      evidenceId: status.resourceName as string,
    };
    const previous = latest.get(creation.campaignId);
    if (
      !previous ||
      previous.addedAt < addedAt ||
      (previous.addedAt === addedAt &&
        previous.evidenceId < creation.evidenceId)
    )
      latest.set(creation.campaignId, creation);
  }
  return { creations: [...latest.values()], ignored };
}
