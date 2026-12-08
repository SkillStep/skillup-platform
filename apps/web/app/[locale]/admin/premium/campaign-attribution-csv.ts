import {
  buildDailyReportWideRows,
  type CampaignDailyRow,
} from "./campaign-daily-report-model";

export type CampaignCsvSource = Readonly<{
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

function csvCell(value: string | number): string {
  const raw = String(value ?? "");
  if (/[",\n\r]/.test(raw)) return `"${raw.replaceAll('"', '""')}"`;
  return raw;
}

/** CSV matching admin Daily report wide table (ops merged). */
export function buildCampaignAttributionCsv(campaign: CampaignCsvSource): string {
  const { headers, rows } = buildDailyReportWideRows(campaign.daily);
  const lines = [headers.map((cell) => csvCell(cell)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => csvCell(cell)).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function downloadCampaignAttributionCsv(
  campaign: CampaignCsvSource,
  filename = "premium-campaign-attribution.csv",
): void {
  const csv = buildCampaignAttributionCsv(campaign);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
