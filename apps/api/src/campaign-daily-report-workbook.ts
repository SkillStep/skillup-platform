import type { CampaignOpsDailyMetrics } from "./campaign-ops-daily-metrics.js";
import type { CampaignAttributionReport } from "./premium-campaign-attribution-report.js";

const OPS_HEADERS = [
  "Traffic on landing page",
  "Traffic on SkillUp paywall",
  "HE traffic",
  "NON HE traffic",
  "Untagged HE",
  "Traffic on JazzCash paywall",
  "MPIN count",
  "Success count",
  "Failure count",
  "Failure reasons",
  "Insufficient balance",
] as const;

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function platformLabel(platform: string): string {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "d" || normalized === "default") return "Default";
  if (normalized === "t" || normalized === "tiktok") return "TikTok";
  return platform.trim() || "—";
}

function formatFailureReasons(ops: CampaignOpsDailyMetrics): string {
  if (ops.failureReasons.length === 0) return "(none)";
  return ops.failureReasons.map((row) => `${row.reason} (${row.count})`).join("; ");
}

function meaningful(key: string): boolean {
  const trimmed = key.trim();
  return Boolean(trimmed) && trimmed !== "none" && trimmed !== "unknown";
}

function collectKeys(
  daily: CampaignAttributionReport["daily"],
  field: "byPlatform" | "byPackage" | "byParameter",
): string[] {
  const keys = new Set<string>();
  for (const day of daily) {
    for (const [key, count] of Object.entries(day[field])) {
      if (count > 0 && meaningful(key)) keys.add(key);
    }
  }
  return [...keys].sort((left, right) => left.localeCompare(right));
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

function workbookXml(sheets: readonly Readonly<{ name: string; xml: string }>[]): string {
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

/** Email 1 workbook: ops funnel + Daily attribution (platforms / Total Sub). */
export function buildCampaignOpsAttributionWorkbookXml(
  report: CampaignAttributionReport,
): string {
  const platforms = collectKeys(report.daily, "byPlatform");
  const packages = collectKeys(report.daily, "byPackage");
  const parameters = collectKeys(report.daily, "byParameter");

  const dailyHeaders = [
    "Date",
    ...OPS_HEADERS,
    ...platforms.map((platform) => platformLabel(platform)),
    "Total Sub",
    ...packages.map((pkg) => `Plan ${pkg}`),
    ...parameters.map((parameter) => `Param ${parameter}`),
  ];

  const dailyRows = report.daily.map((day) => {
    const ops = day.ops;
    return [
      day.date,
      ops.landingTraffic,
      ops.paywallTraffic,
      ops.heTraffic,
      ops.nonHeTraffic,
      ops.untaggedNetworkTraffic,
      ops.jazzcashPaywallTraffic,
      ops.mpinCount,
      ops.successCount,
      ops.failureCount,
      formatFailureReasons(ops),
      ops.insufficientBalanceCount,
      ...platforms.map((platform) => day.byPlatform[platform] ?? 0),
      day.subscriptions,
      ...packages.map((pkg) => day.byPackage[pkg] ?? 0),
      ...parameters.map((parameter) => day.byParameter[parameter] ?? 0),
    ];
  });

  return workbookXml([
    { name: "Ops + Attribution", xml: sheetRowsXml(dailyHeaders, dailyRows) },
  ]);
}

/** Email 2 workbook: Basic View + Detailed pivots only. */
export function buildCampaignBasicDetailedWorkbookXml(report: CampaignAttributionReport): string {
  const basicHeaders = ["Date", "Platform", "Plan ID", "Parameter", "Total Sub"];
  const basicRows = report.basic.map((row) => [
    row.date,
    platformLabel(row.platform),
    row.package,
    row.parameter,
    row.subscriptions,
  ]);

  const detailedHeaders = ["Date", "Platform", "Parameter", "Total"];
  const detailedRows = report.detailed.platformByParameter.map((row) => [
    row.date,
    platformLabel(row.platform),
    row.parameter,
    row.subscriptions,
  ]);

  const planHeaders = ["Date", "Plan ID", "Parameter", "Total"];
  const planRows = report.detailed.packageByParameter.map((row) => [
    row.date,
    row.package,
    row.parameter,
    row.subscriptions,
  ]);

  return workbookXml([
    { name: "Basic View", xml: sheetRowsXml(basicHeaders, basicRows) },
    { name: "Detailed Platform", xml: sheetRowsXml(detailedHeaders, detailedRows) },
    { name: "Plan x Parameter", xml: sheetRowsXml(planHeaders, planRows) },
  ]);
}
