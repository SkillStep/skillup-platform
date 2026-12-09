import {
  buildDailyReportWideRows,
  type CampaignDailyOps,
  type CampaignDailyRow,
  TIKTOK_CLIENT_DAILY_HEADERS,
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

/**
 * SpreadsheetML workbook matching admin Daily report (ops merged) + Detailed View pivots.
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

/** Single-sheet client Excel: paid TikTok traffic only (`ttclid`). */
export function buildTikTokClientDailySpreadsheetXml(daily: readonly CampaignDailyRow[]): string {
  const rows = tiktokClientDailyRows(daily);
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

export function downloadTikTokClientDailySpreadsheet(
  daily: readonly CampaignDailyRow[],
  filename = "skillup-tiktok-client-daily.xls",
): void {
  triggerSpreadsheetDownload(buildTikTokClientDailySpreadsheetXml(daily), filename);
}

export type { CampaignDailyOps };
