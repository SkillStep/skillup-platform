import {
  buildDailyReportWideRows,
  type CampaignDailyOps,
  type CampaignDailyRow,
  EMPTY_OPS,
  TIKTOK_CAMPAIGN_HISTORY_START_DATE,
  TIKTOK_CLIENT_DAILY_HEADERS,
  TIKTOK_TTCLID_FIELD_LIVE_DATE,
  TRACKING_DATA_UNAVAILABLE,
  tiktokClientDailyRows,
} from "./campaign-daily-report-model";
import { buildCampaignDetailedPivotTables } from "./campaign-detailed-view";

export type CampaignSpreadsheetSource = Readonly<{
  detailed: Readonly<{
    platformByParameter: readonly Readonly<{
      date: string;
      platform: string;
      parameter: string;
      subscriptions: number;
    }>[];
    packageByParameter: readonly Readonly<{
      date: string;
      package: string;
      parameter: string;
      subscriptions: number;
    }>[];
  }>;
  basic?: readonly Readonly<{
    date: string;
    platform: string;
    package: string;
    parameter: string;
    subscriptions: number;
  }>[];
  daily: readonly CampaignDailyRow[];
}>;

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sheetRowsXml(
  headers: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  const headerXml = `<Row>${headers
    .map(
      (cell) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`,
    )
    .join("")}</Row>`;
  const bodyXml = rows
    .map((cells, index) => {
      const style = index % 2 === 0 ? "Odd" : "Even";
      return `<Row>${cells
        .map((cell) => {
          const isNumber = typeof cell === "number";
          return `<Cell ss:StyleID="${style}"><Data ss:Type="${isNumber ? "Number" : "String"}">${escapeXml(String(cell))}</Data></Cell>`;
        })
        .join("")}</Row>`;
    })
    .join("");
  return `${headerXml}${bodyXml}`;
}

function detailedSheetRows(
  title: string,
  parameters: readonly string[],
  dates: readonly string[],
  cells: Readonly<Record<string, Readonly<Record<string, number>>>>,
  totals: Readonly<Record<string, number>>,
): { name: string; xml: string } {
  const headers = ["Date", ...parameters, "Total"];
  const rows = dates.map((date) => [
    date,
    ...parameters.map((parameter) => cells[date]?.[parameter] ?? 0),
    totals[date] ?? 0,
  ]);
  const safeName = title.replaceAll(/[\\/*?:[\]]/g, "-").slice(0, 31) || "Detailed";
  return { name: safeName, xml: sheetRowsXml(headers, rows) };
}

function workbookShell(worksheetXml: string): string {
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#181B20" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Odd">
   <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Even">
   <Interior ss:Color="#E8EAED" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 ${worksheetXml}
</Workbook>
`;
}

function isTikTokPlatform(platform: string): boolean {
  const normalized = platform.trim().toLowerCase();
  return normalized === "t" || normalized === "tiktok";
}

/**
 * SpreadsheetML workbook matching admin Daily report (attribution) + Detailed View pivots.
 */
export function buildCampaignAttributionSpreadsheetXml(
  campaign: CampaignSpreadsheetSource,
): string {
  const daily = buildDailyReportWideRows(campaign.daily);
  const pivots = buildCampaignDetailedPivotTables(campaign.detailed.platformByParameter);

  const sheets: { name: string; xml: string }[] = [
    { name: "Daily report", xml: sheetRowsXml(daily.headers, daily.rows) },
  ];

  for (const table of [...pivots.left, ...pivots.right]) {
    sheets.push(
      detailedSheetRows(table.title, table.parameters, table.dates, table.cells, table.totals),
    );
  }

  if (campaign.detailed.packageByParameter.length > 0) {
    const headers = ["Date", "Plan ID", "Parameter", "Total"];
    const rows = campaign.detailed.packageByParameter.map((row) => [
      row.date,
      row.package,
      row.parameter,
      row.subscriptions,
    ]);
    sheets.push({ name: "Plan x Parameter", xml: sheetRowsXml(headers, rows) });
  }

  const worksheetXml = sheets
    .map(
      (sheet) =>
        `<Worksheet ss:Name="${escapeXml(sheet.name)}"><Table>${sheet.xml}</Table></Worksheet>`,
    )
    .join("");

  return workbookShell(worksheetXml);
}

function triggerSpreadsheetDownload(xml: string, filename: string): void {
  const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".xls") ? filename : `${filename}.xls`;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadCampaignAttributionSpreadsheet(
  campaign: CampaignSpreadsheetSource,
  filename = "premium-campaign-attribution.xls",
): void {
  triggerSpreadsheetDownload(buildCampaignAttributionSpreadsheetXml(campaign), filename);
}

/** Inclusive YYYY-MM-DD range in calendar days (PKT date strings). */
function enumerateDateStrings(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  const [fy, fm, fd] = fromDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = toDate.split("-").map(Number) as [number, number, number];
  let cursor = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  while (cursor <= end) {
    const d = new Date(cursor);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    out.push(`${y}-${m}-${day}`);
    cursor += 24 * 60 * 60 * 1000;
  }
  return out;
}

function padTikTokDailyHistory(
  daily: readonly CampaignDailyRow[],
  startDate: string = TIKTOK_CAMPAIGN_HISTORY_START_DATE,
): CampaignDailyRow[] {
  if (daily.length === 0) {
    return enumerateDateStrings(startDate, startDate).map((date) => ({
      date,
      subscriptions: 0,
      byPlatform: {},
      byPackage: {},
      byParameter: {},
      tiktokPaidOps: { ...EMPTY_OPS },
    }));
  }
  const byDate = new Map(daily.map((row) => [row.date, row]));
  const last = [...byDate.keys()].sort((a, b) => a.localeCompare(b)).at(-1) ?? startDate;
  const endDate = last < startDate ? startDate : last;
  return enumerateDateStrings(startDate, endDate).map((date) => {
    const existing = byDate.get(date);
    if (existing) return existing;
    return {
      date,
      subscriptions: 0,
      byPlatform: {},
      byPackage: {},
      byParameter: {},
      tiktokPaidOps: { ...EMPTY_OPS },
    };
  });
}

/**
 * TikTok client Excel: paid daily ops (`ttclid`) + campaign-wise Basic/Detailed history
 * from {@link TIKTOK_CAMPAIGN_HISTORY_START_DATE} through the report range (auto-extends).
 */
export function buildTikTokClientDailySpreadsheetXml(campaign: CampaignSpreadsheetSource): string {
  const paddedDaily = padTikTokDailyHistory(campaign.daily);
  const opsRows = tiktokClientDailyRows(paddedDaily);
  const basicRows = (campaign.basic ?? [])
    .filter((row) => isTikTokPlatform(row.platform))
    .map((row) => [row.date, row.platform, row.package, row.parameter, row.subscriptions] as const);
  const detailedPlatform = campaign.detailed.platformByParameter.filter((row) =>
    isTikTokPlatform(row.platform),
  );
  const detailedPackage = campaign.detailed.packageByParameter.filter((row) => {
    // Keep package×parameter rows that appear on TikTok basic days/params when possible.
    return basicRows.some(
      (basic) => basic[0] === row.date && basic[3] === row.parameter && basic[2] === row.package,
    );
  });
  const pivots = buildCampaignDetailedPivotTables(detailedPlatform);

  const recoveryNotes: (readonly (string | number)[])[] = [
    ["Item", "Detail"],
    ["Campaign live (PM)", TIKTOK_CAMPAIGN_HISTORY_START_DATE],
    ["attribution.ttclid field live (prod)", TIKTOK_TTCLID_FIELD_LIVE_DATE],
    [
      "Landing recovery",
      "ttclid recovered from commercial_events.attribution.landingPath query + nginx access logs; Preview click ids excluded",
    ],
    [
      "Wallet / Success Dec 4-6",
      "Verified: zero jazzcash_wallet_link_intents and zero payment_orders — Success=0 is accurate (not unavailable)",
    ],
    [
      "HE / Non-HE",
      "TikTok campaign URLs did not include he= tags; HE split remains 0 when untagged",
    ],
    ["Success definition", "Completed JazzCash wallet link at Rs. 0"],
    ["Excluded", "Direct URL without ttclid; Events Manager Preview ttclid; internal test traffic"],
    ["Payments / subscriptions", "Not modified"],
    ["Unavailable label", TRACKING_DATA_UNAVAILABLE],
  ];

  const sheets: { name: string; xml: string }[] = [
    {
      name: "TikTok Daily",
      xml: sheetRowsXml(TIKTOK_CLIENT_DAILY_HEADERS, opsRows),
    },
    {
      name: "Recovery Notes",
      xml: sheetRowsXml(["Item", "Detail"], recoveryNotes.slice(1)),
    },
    {
      name: "Campaign Basic",
      xml: sheetRowsXml(
        ["Date", "Platform", "Plan ID", "Parameter", "Total Sub"],
        basicRows.map((row) => [...row]),
      ),
    },
  ];

  for (const table of [...pivots.left, ...pivots.right]) {
    sheets.push(
      detailedSheetRows(table.title, table.parameters, table.dates, table.cells, table.totals),
    );
  }

  if (detailedPackage.length > 0) {
    sheets.push({
      name: "Plan x Parameter",
      xml: sheetRowsXml(
        ["Date", "Plan ID", "Parameter", "Total"],
        detailedPackage.map((row) => [row.date, row.package, row.parameter, row.subscriptions]),
      ),
    });
  }

  const worksheetXml = sheets
    .map(
      (sheet) =>
        `<Worksheet ss:Name="${escapeXml(sheet.name)}"><Table>${sheet.xml}</Table></Worksheet>`,
    )
    .join("");

  return workbookShell(worksheetXml);
}

/** @deprecated Prefer full-campaign builder with history sheets. */
export function buildTikTokClientDailySpreadsheetXmlFromDaily(
  daily: readonly CampaignDailyRow[],
): string {
  return buildTikTokClientDailySpreadsheetXml({
    daily,
    detailed: { platformByParameter: [], packageByParameter: [] },
    basic: [],
  });
}

export function downloadTikTokClientDailySpreadsheet(
  campaign: CampaignSpreadsheetSource,
  filename = "skillup-tiktok-client-daily.xls",
): void {
  triggerSpreadsheetDownload(buildTikTokClientDailySpreadsheetXml(campaign), filename);
}

/** Karachi-midnight ISO bounds from history start through end of today (PKT). */
export function tiktokCampaignHistoryQueryParams(now: Date = new Date()): {
  fromIso: string;
  toIso: string;
  startDate: string;
} {
  const startDate = TIKTOK_CAMPAIGN_HISTORY_START_DATE;
  // Approximate PKT offsets: start 00:00 PKT = previous day 19:00 UTC.
  const [year, month, day] = startDate.split("-").map(Number) as [number, number, number];
  const fromIso = new Date(Date.UTC(year, month - 1, day - 1, 19, 0, 0)).toISOString();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "01";
  const todayY = Number(get("year"));
  const todayM = Number(get("month"));
  const todayD = Number(get("day"));
  // End exclusive: tomorrow 00:00 PKT
  const toIso = new Date(Date.UTC(todayY, todayM - 1, todayD, 19, 0, 0)).toISOString();
  return { fromIso, toIso, startDate };
}

export type { CampaignDailyOps };
export { TIKTOK_CAMPAIGN_HISTORY_START_DATE };
