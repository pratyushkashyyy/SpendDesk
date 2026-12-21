import { validDate, dateInZone } from "./reporting";

export function sheetCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else if (field === "" && !closed) quoted = true;
      else throw Error("Invalid CSV quoting.");
    } else if (c === "," && !quoted) {
      row.push(field);
      field = "";
      closed = false;
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      closed = false;
    } else {
      if (closed) throw Error("Invalid CSV text after quoted field.");
      field += c;
    }
  }
  if (quoted) throw Error("Unterminated CSV field.");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
export const sheetCampaignKey = (name: string) =>
  name.trim().replace(/\s+/g, " ");
export function trackerSheetSource(sourceUrl: string) {
  const source = new URL(sourceUrl);
  const id = source.pathname.match(
    /^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/|$)/,
  )?.[1];
  const gid =
    source.searchParams.get("gid") ||
    new URLSearchParams(source.hash.slice(1)).get("gid") ||
    "0";
  if (
    source.protocol !== "https:" ||
    source.hostname !== "docs.google.com" ||
    !id ||
    !/^\d+$/.test(gid)
  )
    throw Error("Choose a Google Sheet source URL.");
  return {
    url: `https://docs.google.com/spreadsheets/d/${id}/edit?gid=${gid}#gid=${gid}`,
    gid,
  };
}
export type SheetCampaign = {
  customerId: string;
  campaignId: string;
  campaign: string;
  createdAt?: string | null;
};
export function planTrackerSheetImport(
  csv: string,
  campaigns: SheetCampaign[],
  sourceUrl: string,
  today = dateInZone("Asia/Kolkata"),
) {
  const source = trackerSheetSource(sourceUrl);
  const rows = sheetCsvRows(csv.replace(/^\uFEFF/, ""));
  const headers = rows[0]?.map((v) => v.trim()) || [];
  const nameAt = headers.indexOf("Campaign Name"),
    dateAt = headers.indexOf("Last Added Date");
  if (nameAt < 0 || dateAt < 0)
    throw Error("Sheet needs Campaign Name and Last Added Date columns.");
  const unmatched: string[] = [],
    ambiguous: string[] = [],
    invalid: { row: number; campaign: string; reason: string }[] = [];
  const matches = new Map<
    string,
    {
      customerId: string;
      campaignId: string;
      campaign: string;
      date: string;
      sourceRow: number;
      sourceUrl: string;
      hasVerifiedDate: boolean;
    }
  >();
  let sourceRows = 0;
  rows.slice(1).forEach((row, index) => {
    if (row.every((cell) => !cell.trim())) return;
    sourceRows++;
    const name = (row[nameAt] || "").trim(),
      date = (row[dateAt] || "").trim();
    if (!name || !validDate(date) || date > today) {
      invalid.push({
        row: index + 2,
        campaign: name,
        reason: "Missing, invalid, or future date.",
      });
      return;
    }
    const candidates = campaigns.filter(
      (c) => sheetCampaignKey(c.campaign) === sheetCampaignKey(name),
    );
    if (!candidates.length) {
      unmatched.push(name);
      return;
    }
    if (candidates.length !== 1) {
      ambiguous.push(name);
      return;
    }
    const c = candidates[0],
      key = `${c.customerId}:${c.campaignId}`;
    if (!matches.has(key) || matches.get(key)!.date < date)
      matches.set(key, {
        ...c,
        date,
        sourceRow: index + 2,
        sourceUrl:
          source.url.split("#")[0] +
          `#gid=${source.gid}&range=A${index + 2}:B${index + 2}`,
        hasVerifiedDate: !!c.createdAt,
      });
  });
  return {
    sourceUrl: source.url,
    sourceRows,
    matches: [...matches.values()],
    unmatched,
    ambiguous,
    invalid,
  };
}
