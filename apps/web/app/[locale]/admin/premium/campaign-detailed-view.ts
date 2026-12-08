export type PlatformParameterRow = Readonly<{
  date: string;
  platform: string;
  parameter: string;
  subscriptions: number;
}>;

export type DetailedPivotTable = Readonly<{
  key: string;
  title: string;
  parameters: readonly string[];
  dates: readonly string[];
  /** date → parameter → count */
  cells: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** date → row total */
  totals: Readonly<Record<string, number>>;
}>;

function meaningfulDim(value: string): boolean {
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed !== "none" && trimmed !== "unknown";
}

/** Ad-network title for the left Detailed View column. */
export function adNetworkDetailedTitle(platform: string): string | null {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "t" || normalized === "tiktok") return "TikTok";
  if (normalized === "m" || normalized === "meta" || normalized === "fb" || normalized === "f") {
    return "Meta";
  }
  if (normalized === "g" || normalized === "google") return "Google";
  return null;
}

/** Landing-style title for the right Detailed View column. */
export function landingDetailedTitle(platform: string): string {
  const raw = platform.trim();
  if (!meaningfulDim(raw)) return "Landing (—)";
  if (raw.toLowerCase() === "d" || raw.toLowerCase() === "default") return "Landing (Default)";
  if (raw.toLowerCase() === "t") return "Landing 2 (T)";
  return `Landing (${raw})`;
}

/** Display label for Daily report Platform columns (codes stay as data keys). */
export function dailyReportPlatformLabel(platform: string): string {
  const normalized = platform.trim().toLowerCase();
  if (normalized === "d" || normalized === "default") return "Default";
  if (normalized === "t" || normalized === "tiktok") return "TikTok";
  return platform.trim() || "—";
}

function buildPivotForPlatform(
  rows: readonly PlatformParameterRow[],
  platform: string,
  title: string,
): DetailedPivotTable {
  const filtered = rows.filter((row) => row.platform === platform && meaningfulDim(row.parameter));
  const parameterSet = new Set<string>();
  const dateSet = new Set<string>();
  const cells: Record<string, Record<string, number>> = {};
  const totals: Record<string, number> = {};

  for (const row of filtered) {
    parameterSet.add(row.parameter);
    dateSet.add(row.date);
    let byParam = cells[row.date];
    if (!byParam) {
      byParam = {};
      cells[row.date] = byParam;
    }
    byParam[row.parameter] = (byParam[row.parameter] ?? 0) + row.subscriptions;
    totals[row.date] = (totals[row.date] ?? 0) + row.subscriptions;
  }

  const parameters = [...parameterSet].sort((left, right) => left.localeCompare(right));
  const dates = [...dateSet].sort((left, right) => left.localeCompare(right));

  return {
    key: `${title}:${platform}`,
    title,
    parameters,
    dates,
    cells,
    totals,
  };
}

/**
 * Maidan-style Detailed View:
 * - Left: ad-network pivots (TikTok / Meta / …)
 * - Right: Landing (code) pivots for every platform (D → Landing (Default), T → Landing 2 (T), …)
 */
export function buildCampaignDetailedPivotTables(
  rows: readonly PlatformParameterRow[],
): Readonly<{ left: readonly DetailedPivotTable[]; right: readonly DetailedPivotTable[] }> {
  const platforms = [
    ...new Set(rows.map((row) => row.platform).filter((platform) => meaningfulDim(platform))),
  ].sort((left, right) => left.localeCompare(right));

  const left: DetailedPivotTable[] = [];
  const right: DetailedPivotTable[] = [];

  for (const platform of platforms) {
    const adTitle = adNetworkDetailedTitle(platform);
    if (adTitle) {
      left.push(buildPivotForPlatform(rows, platform, adTitle));
    }
    right.push(buildPivotForPlatform(rows, platform, landingDetailedTitle(platform)));
  }

  return { left, right };
}
