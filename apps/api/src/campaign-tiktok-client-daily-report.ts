import type { CampaignOpsDailyMetrics } from "./campaign-ops-daily-metrics.js";

/** Client-facing TikTok paid-campaign daily columns (single sheet). */
export const TIKTOK_CLIENT_DAILY_HEADERS = [
  "Date",
  "Traffic on Landing Page",
  "HE Traffic",
  "Non-HE Traffic",
  "Traffic on JazzCash Paywall",
  "MPIN Count",
  "Success Count",
  "Failure Count",
  "Failure Reasons",
] as const;

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatFailureReasons(ops: CampaignOpsDailyMetrics): string {
  if (ops.failureReasons.length === 0) return "(none)";
  return ops.failureReasons.map((row) => `${row.reason} (${row.count})`).join("; ");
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

export function buildTikTokClientDailyRows(
  opsRows: readonly CampaignOpsDailyMetrics[],
): readonly (readonly (string | number)[])[] {
  return opsRows.map((ops) => [
    ops.date,
    ops.landingTraffic,
    ops.heTraffic,
    ops.nonHeTraffic,
    ops.jazzcashPaywallTraffic,
    ops.mpinCount,
    ops.successCount,
    ops.failureCount,
    formatFailureReasons(ops),
  ]);
}

/** Single-sheet Excel for TikTok paid campaign traffic only (`ttclid` present). */
export function buildTikTokClientDailyReportWorkbookXml(
  opsRows: readonly CampaignOpsDailyMetrics[],
): string {
  const rows = buildTikTokClientDailyRows(opsRows);
  const worksheetXml = `<Worksheet ss:Name="TikTok Daily"><Table>${sheetRowsXml(
    TIKTOK_CLIENT_DAILY_HEADERS,
    rows,
  )}</Table></Worksheet>`;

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

export function buildTikTokClientDailyReportCsv(
  opsRows: readonly CampaignOpsDailyMetrics[],
): string {
  const escapeCsv = (value: string | number) => {
    const raw = String(value ?? "");
    if (/[",\n\r]/.test(raw)) return `"${raw.replaceAll('"', '""')}"`;
    return raw;
  };
  const lines = [
    TIKTOK_CLIENT_DAILY_HEADERS.join(","),
    ...buildTikTokClientDailyRows(opsRows).map((row) => row.map(escapeCsv).join(",")),
  ];
  return `${lines.join("\n")}\n`;
}
