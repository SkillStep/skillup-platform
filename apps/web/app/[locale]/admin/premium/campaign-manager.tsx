"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import styles from "./premium.module.css";

const SLOT_COUNT = 8;

type AttributePair = Readonly<{ key: string; value: string }>;

type AdminCampaign = Readonly<{
  id: string;
  name: string;
  landingPageUrl: string;
  attributes: readonly AttributePair[];
  generatedUrl: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}>;

type DailyLogRow = Readonly<{
  date: string;
  landingTraffic: number;
  heTraffic: number;
  nonHeTraffic: number;
  jazzcashPaywallTraffic: number;
  mpinCount: number;
  successCount: number;
  failureCount: number;
  failureReasons: readonly Readonly<{ reason: string; count: number }>[];
}>;

const SUGGESTED_KEYS = [
  "utm",
  "package",
  "parameter",
  "payment",
  "he",
  "utm_campaign",
  "utm_content",
  "ttclid",
] as const;

const KEY_HELP: Readonly<Record<string, string>> = {
  utm: "Traffic source (example: T)",
  package: "Plan package id (example: 2)",
  parameter: "Offer / creative code (example: 20percentoff)",
  payment: "Payment rail (example: jazzcash)",
  he: "Header enrichment flag (example: 1)",
  utm_campaign: "Ads campaign name",
  utm_content: "Ads creative variant",
  ttclid: "TikTok click id",
};

function defaultAttributes(): AttributePair[] {
  return [
    { key: "utm", value: "" },
    { key: "package", value: "" },
    { key: "parameter", value: "" },
    { key: "payment", value: "" },
  ];
}

function normalizeAttributes(attributes: readonly AttributePair[]): AttributePair[] {
  const filled = attributes
    .filter((item) => item.key.trim() || item.value.trim())
    .slice(0, SLOT_COUNT)
    .map((item) => ({ key: item.key, value: item.value }));
  return filled.length > 0 ? filled : defaultAttributes();
}

function filledAttributes(attributes: readonly AttributePair[]): AttributePair[] {
  return attributes.filter((item) => item.key.trim() && item.value.trim());
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Readonly<{ message?: string }>;
    if (typeof body.message === "string" && body.message.trim()) return body.message;
  } catch {
    // ignore
  }
  return "The campaign request could not be completed.";
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error(await readError(response));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function defaultLogRange(): Readonly<{ from: string; to: string }> {
  const to = new Date();
  const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

function previewUrl(landingPageUrl: string, attributes: readonly AttributePair[]): string {
  const filled = filledAttributes(attributes);
  const trimmed = landingPageUrl.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    for (const item of filled) url.searchParams.set(item.key.trim(), item.value.trim());
    return url.toString();
  } catch {
    try {
      const url = new URL(
        trimmed.startsWith("/") ? trimmed : `/${trimmed}`,
        "https://skillup.invalid",
      );
      for (const item of filled) url.searchParams.set(item.key.trim(), item.value.trim());
      return `${url.pathname}${url.search}`;
    } catch {
      return trimmed;
    }
  }
}

function formatFailureReasons(
  reasons: readonly Readonly<{ reason: string; count: number }>[],
): string {
  if (reasons.length === 0) return "—";
  return reasons.map((item) => `${item.reason} (${String(item.count)})`).join("; ");
}

export type CampaignLogsViewPayload = Readonly<{
  campaign: AdminCampaign;
  report: Readonly<{
    reportSchemaVersion: string;
    timezone: string;
    effectiveRange: Readonly<{ from: string; to: string; preset: string }>;
    totals: Readonly<{ subscriptions: number; amountMinor: number }>;
    basic: readonly Readonly<{
      date: string;
      platform: string;
      package: string;
      parameter: string;
      subscriptions: number;
      amountMinor: number;
    }>[];
    detailed: Readonly<{
      platformByParameter: readonly Readonly<{
        date: string;
        platform: string;
        parameter: string;
        subscriptions: number;
        amountMinor: number;
      }>[];
      packageByParameter: readonly Readonly<{
        date: string;
        package: string;
        parameter: string;
        subscriptions: number;
        amountMinor: number;
      }>[];
    }>;
    daily: readonly Readonly<{
      date: string;
      subscriptions: number;
      amountMinor: number;
      byPlatform: Readonly<Record<string, number>>;
      byPackage: Readonly<Record<string, number>>;
      byParameter: Readonly<Record<string, number>>;
    }>[];
  }>;
}>;

type Props = Readonly<{
  canManage: boolean;
  onCampaignFilterChange: (campaign: AdminCampaign | null) => void;
  onCampaignLogsViewed: (payload: CampaignLogsViewPayload | null) => void;
}>;

export function CampaignManager({
  canManage,
  onCampaignFilterChange,
  onCampaignLogsViewed,
}: Props) {
  const [items, setItems] = useState<readonly AdminCampaign[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [landingPageUrl, setLandingPageUrl] = useState("https://skillupshop.codistan.org/landing2");
  const [attributes, setAttributes] = useState<AttributePair[]>(defaultAttributes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [logs, setLogs] = useState<readonly DailyLogRow[]>([]);
  const [logFrom, setLogFrom] = useState(defaultLogRange().from.slice(0, 10));
  const [logTo, setLogTo] = useState(defaultLogRange().to.slice(0, 10));
  const [copied, setCopied] = useState(false);

  const livePreview = useMemo(
    () => previewUrl(landingPageUrl, attributes),
    [attributes, landingPageUrl],
  );

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  );

  const filled = useMemo(() => filledAttributes(attributes), [attributes]);

  const logTotals = useMemo(() => {
    return logs.reduce(
      (acc, row) => ({
        landing: acc.landing + row.landingTraffic,
        success: acc.success + row.successCount,
        failure: acc.failure + row.failureCount,
      }),
      { landing: 0, success: 0, failure: 0 },
    );
  }, [logs]);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setSelectedId("");
    setName("");
    setLandingPageUrl("https://skillupshop.codistan.org/landing2");
    setAttributes(defaultAttributes());
    setCopied(false);
    setLogs([]);
    onCampaignLogsViewed(null);
  }, [onCampaignLogsViewed]);

  const loadCampaigns = useCallback(async () => {
    const response =
      await requestJson<Readonly<{ items: readonly AdminCampaign[] }>>("/admin/campaigns");
    setItems(response.items);
    return response.items;
  }, []);

  useEffect(() => {
    void loadCampaigns().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : "Failed to load campaigns.");
    });
  }, [loadCampaigns]);

  useEffect(() => {
    onCampaignFilterChange(selected);
  }, [onCampaignFilterChange, selected]);

  function updateAttribute(index: number, patch: Partial<AttributePair>): void {
    setAttributes((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  }

  function addAttribute(): void {
    if (attributes.length >= SLOT_COUNT || !canManage) return;
    const used = new Set(attributes.map((item) => item.key.trim()).filter(Boolean));
    const nextKey = SUGGESTED_KEYS.find((key) => !used.has(key)) ?? "";
    setAttributes((current) => [...current, { key: nextKey, value: "" }]);
  }

  function removeAttribute(index: number): void {
    setAttributes((current) => {
      if (current.length <= 1) return [{ key: "", value: "" }];
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
  }

  function loadIntoForm(campaign: AdminCampaign): void {
    const switched = campaign.id !== selectedId;
    setEditingId(campaign.id);
    setSelectedId(campaign.id);
    setName(campaign.name);
    setLandingPageUrl(campaign.landingPageUrl);
    setAttributes(normalizeAttributes(campaign.attributes));
    setMessage(null);
    setError(null);
    setCopied(false);
    if (switched) {
      setLogs([]);
      onCampaignLogsViewed(null);
    }
  }

  async function onSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = {
        name: name.trim(),
        landingPageUrl: landingPageUrl.trim(),
        attributes: filledAttributes(attributes),
      };
      if (body.attributes.length === 0) {
        throw new Error("Add at least one parameter with both a key and a value.");
      }
      const response = editingId
        ? await requestJson<Readonly<{ campaign: AdminCampaign }>>(
            `/admin/campaigns/${editingId}`,
            { method: "PATCH", body: JSON.stringify(body) },
          )
        : await requestJson<Readonly<{ campaign: AdminCampaign }>>("/admin/campaigns", {
            method: "POST",
            body: JSON.stringify(body),
          });
      await loadCampaigns();
      loadIntoForm(response.campaign);
      setMessage(
        editingId
          ? "Campaign updated. Tracking URL regenerated."
          : "Campaign saved. Tracking URL is ready to copy.",
      );
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveSelected(): Promise<void> {
    if (!selectedId || !canManage) return;
    setBusy(true);
    setError(null);
    try {
      await requestJson(`/admin/campaigns/${selectedId}/archive`, { method: "POST", body: "{}" });
      setMessage("Campaign archived.");
      resetForm();
      await loadCampaigns();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : "Archive failed.");
    } finally {
      setBusy(false);
    }
  }

  async function copyUrl(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setMessage("Generated URL copied to clipboard.");
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setError("Clipboard copy failed. Select the URL and copy manually.");
    }
  }

  async function loadLogs(): Promise<void> {
    if (!selectedId) {
      setError("Select a saved campaign before viewing logs.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const from = new Date(`${logFrom}T00:00:00+05:00`);
      const to = new Date(`${logTo}T00:00:00+05:00`);
      to.setDate(to.getDate() + 1);
      const fromIso = from.toISOString();
      const toIso = to.toISOString();
      const rangeQuery = `from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;
      const [logsResponse, attributionResponse] = await Promise.all([
        requestJson<Readonly<{ rows: readonly DailyLogRow[]; campaign: AdminCampaign }>>(
          `/admin/campaigns/${selectedId}/daily-logs?${rangeQuery}`,
        ),
        requestJson<CampaignLogsViewPayload>(
          `/admin/campaigns/${selectedId}/attribution-report?${rangeQuery}`,
        ),
      ]);
      setLogs(logsResponse.rows);
      onCampaignLogsViewed({
        campaign: attributionResponse.campaign,
        report: attributionResponse.report,
      });
      setMessage(
        `Loaded ${String(logsResponse.rows.length)} day(s) for ${logsResponse.campaign.name}.`,
      );
    } catch (logError) {
      setLogs([]);
      onCampaignLogsViewed(null);
      setError(logError instanceof Error ? logError.message : "Campaign logs failed to load.");
    } finally {
      setBusy(false);
    }
  }

  function onCampaignNameChange(nextId: string): void {
    setSelectedId(nextId);
    setLogs([]);
    onCampaignLogsViewed(null);
    setMessage(null);
    setError(null);
    if (!nextId) return;
    const match = items.find((item) => item.id === nextId);
    if (match) {
      setEditingId(null);
      setName(match.name);
      setLandingPageUrl(match.landingPageUrl);
      setAttributes(normalizeAttributes(match.attributes));
    }
  }

  async function exportLogs(): Promise<void> {
    if (!selectedId) {
      setError("Select a saved campaign before exporting.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const from = new Date(`${logFrom}T00:00:00+05:00`);
      const to = new Date(`${logTo}T00:00:00+05:00`);
      to.setDate(to.getDate() + 1);
      const response = await fetch(
        `/api/v1/admin/campaigns/${selectedId}/daily-logs/export?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) throw new Error(await readError(response));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `campaign-daily-logs-${selectedId.slice(0, 8)}.xls`;
      anchor.click();
      URL.revokeObjectURL(objectUrl);
      setMessage("Excel export downloaded.");
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Excel export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section aria-labelledby="campaign-builder-title">
        <div className={styles["campaignToolbar"]}>
          <div>
            <h2 id="campaign-builder-title">Campaign attributes &amp; URL generator</h2>
            <p className={styles["hint"]}>
              Create a landing-page tracking link with query parameters, then use it for date-wise
              conversion logs.
            </p>
          </div>
          {canManage ? (
            <button
              type="button"
              className={styles["secondary"]}
              onClick={resetForm}
              disabled={busy}
            >
              New campaign
            </button>
          ) : null}
        </div>

        {error ? (
          <p className={`${styles["message"]} ${styles["error"]}`} role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className={styles["message"]} role="status">
            {message}
          </p>
        ) : null}

        <div className={styles["filters"]}>
          <label className={styles["search"]}>
            <span>Open saved campaign</span>
            <select
              value={selectedId}
              disabled={busy || items.length === 0}
              onChange={(event) => {
                const next = items.find((item) => item.id === event.target.value);
                if (next) loadIntoForm(next);
                else resetForm();
              }}
            >
              <option value="">Select a campaign to edit…</option>
              {items.map((campaign) => (
                <option value={campaign.id} key={campaign.id}>
                  {campaign.name}
                  {campaign.status === "archived" ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </label>
          <p className={styles["range"]}>
            {items.length === 0
              ? "No saved campaigns yet."
              : `${String(items.length)} saved · ${String(filled.length)} active parameter${filled.length === 1 ? "" : "s"} in the form`}
          </p>
        </div>

        <form className={styles["panelForm"]} onSubmit={(event) => void onSave(event)}>
          <h3>{editingId ? "Edit campaign" : "Create campaign"}</h3>
          <label>
            <span>Campaign name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="TikTok yearly 20% off"
              required
              disabled={!canManage || busy}
            />
          </label>
          <label className={styles["full"]}>
            <span>Landing page URL</span>
            <input
              value={landingPageUrl}
              onChange={(event) => setLandingPageUrl(event.target.value)}
              placeholder="https://skillupshop.codistan.org/landing2"
              required
              disabled={!canManage || busy}
            />
          </label>

          <div className={styles["full"]}>
            <div className={styles["campaignParamHeader"]}>
              <div>
                <span className={styles["campaignParamTitle"]}>URL parameters</span>
                <p className={styles["hint"]}>
                  These become <code>?key=value</code> on the tracking link. Maximum {SLOT_COUNT}.
                </p>
              </div>
              {canManage && attributes.length < SLOT_COUNT ? (
                <button
                  type="button"
                  className={styles["secondary"]}
                  disabled={busy}
                  onClick={addAttribute}
                >
                  Add parameter
                </button>
              ) : null}
            </div>

            <div className={styles["campaignParamList"]}>
              <div className={styles["campaignParamHead"]} aria-hidden="true">
                <span>Parameter key</span>
                <span>Value</span>
                <span />
              </div>
              {attributes.map((item, index) => {
                const trimmedKey = item.key.trim();
                const isKnown = (SUGGESTED_KEYS as readonly string[]).includes(trimmedKey);
                const selectValue = isKnown ? trimmedKey : trimmedKey ? "__custom__" : "";
                return (
                  <div className={styles["campaignParamRow"]} key={`attr-${String(index)}`}>
                    <label>
                      <span className={styles["srOnly"]}>Parameter key {index + 1}</span>
                      <select
                        value={selectValue}
                        disabled={!canManage || busy}
                        onChange={(event) => {
                          const next = event.target.value;
                          if (next === "__custom__") {
                            updateAttribute(index, {
                              key: isKnown ? "" : item.key,
                            });
                            return;
                          }
                          updateAttribute(index, { key: next });
                        }}
                      >
                        <option value="">Select key…</option>
                        {SUGGESTED_KEYS.map((key) => (
                          <option value={key} key={key}>
                            {key}
                          </option>
                        ))}
                        <option value="__custom__">Custom key…</option>
                      </select>
                      {selectValue === "__custom__" ? (
                        <input
                          className={styles["campaignParamCustomKey"]}
                          value={item.key}
                          onChange={(event) => updateAttribute(index, { key: event.target.value })}
                          placeholder="custom_key"
                          disabled={!canManage || busy}
                          autoComplete="off"
                          spellCheck={false}
                        />
                      ) : null}
                      <small>{KEY_HELP[trimmedKey] ?? "Custom query parameter"}</small>
                    </label>
                    <label>
                      <span className={styles["srOnly"]}>Parameter value {index + 1}</span>
                      <input
                        value={item.value}
                        onChange={(event) => updateAttribute(index, { value: event.target.value })}
                        placeholder="Enter value"
                        disabled={!canManage || busy}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <small>
                        {trimmedKey && item.value.trim()
                          ? `${trimmedKey}=${item.value.trim()}`
                          : "Both key and value are required"}
                      </small>
                    </label>
                    {canManage ? (
                      <button
                        type="button"
                        className={styles["smallButton"]}
                        disabled={busy || attributes.length <= 1}
                        onClick={() => removeAttribute(index)}
                      >
                        Remove
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className={`${styles["full"]} ${styles["access"]}`}>
            <div className={styles["campaignUrlPreview"]}>
              <strong>Generated URL</strong>
              <code>
                {livePreview || "Add a landing page and at least one complete parameter."}
              </code>
            </div>
            <button
              type="button"
              className={styles["secondary"]}
              disabled={!livePreview}
              onClick={() => void copyUrl(livePreview)}
            >
              {copied ? "Copied" : "Copy URL"}
            </button>
          </div>

          {canManage ? (
            <div className={styles["actions"]}>
              <button type="submit" disabled={busy}>
                {editingId ? "Save changes" : "Save campaign"}
              </button>
              {editingId ? (
                <button
                  type="button"
                  className={styles["danger"]}
                  disabled={busy}
                  onClick={() => void archiveSelected()}
                >
                  Archive
                </button>
              ) : null}
            </div>
          ) : (
            <p className={styles["hint"]}>
              Your role can view campaigns but not create or edit them.
            </p>
          )}
        </form>
      </section>

      {items.length > 0 ? (
        <section aria-labelledby="saved-campaigns-title">
          <h2 id="saved-campaigns-title">Saved campaigns</h2>
          <div className={styles["cards"]}>
            {items.map((campaign) => {
              const attrCount = filledAttributes(campaign.attributes).length;
              return (
                <article className={styles["case"]} key={campaign.id}>
                  <div className={styles["campaignListItemTop"]}>
                    <h3>{campaign.name}</h3>
                    <span
                      className={`${styles["status"]} ${
                        campaign.status === "active" ? styles["statusGood"] : styles["statusWarn"]
                      }`}
                    >
                      {campaign.status}
                    </span>
                  </div>
                  <p>
                    {String(attrCount)} parameter{attrCount === 1 ? "" : "s"} ·{" "}
                    <code className={styles["campaignListUrl"]}>{campaign.generatedUrl}</code>
                  </p>
                  <div className={styles["inlineActions"]}>
                    <button
                      type="button"
                      className={styles["smallButton"]}
                      onClick={() => loadIntoForm(campaign)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={styles["smallButton"]}
                      onClick={() => void copyUrl(campaign.generatedUrl)}
                    >
                      Copy URL
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="campaign-logs-title">
        <div className={styles["campaignToolbar"]}>
          <div>
            <h2 id="campaign-logs-title">View campaign logs</h2>
            <p className={styles["hint"]}>
              Choose a saved campaign and date range, then View Logs. Daily Conversion Log is TikTok
              paid clicks only; Basic / Detailed use overall campaign URL traffic (wallet-link
              Success at Rs. 0).
            </p>
          </div>
        </div>

        <div className={styles["filters"]}>
          <label>
            <span>Campaign Name</span>
            <select
              value={selectedId}
              onChange={(event) => onCampaignNameChange(event.target.value)}
              disabled={busy || items.length === 0}
            >
              <option value="">Select campaign</option>
              {items.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                  {campaign.status === "archived" ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>From</span>
            <input
              type="date"
              value={logFrom}
              onChange={(event) => setLogFrom(event.target.value)}
              disabled={busy}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={logTo}
              onChange={(event) => setLogTo(event.target.value)}
              disabled={busy}
            />
          </label>
          <button
            type="button"
            className={styles["secondary"]}
            disabled={busy || !selectedId}
            onClick={() => void loadLogs()}
          >
            View Logs
          </button>
          <button
            type="button"
            className={styles["campaignCsvButton"]}
            disabled={busy || !selectedId}
            onClick={() => void exportLogs()}
          >
            Export Excel
          </button>
        </div>

        {logs.length > 0 ? (
          <div className={styles["kpiGrid"]}>
            <article className={styles["kpi"]}>
              <span>Landing traffic</span>
              <strong>{logTotals.landing.toLocaleString()}</strong>
              <small>Across loaded days</small>
            </article>
            <article className={styles["kpi"]}>
              <span>Success count</span>
              <strong>{logTotals.success.toLocaleString()}</strong>
              <small>Completed conversions</small>
            </article>
            <article className={styles["kpi"]}>
              <span>Failure count</span>
              <strong>{logTotals.failure.toLocaleString()}</strong>
              <small>Failed payment attempts</small>
            </article>
          </div>
        ) : null}

        <div className={styles["campaignReport"]}>
          <h3 className={styles["campaignBanner"]}>Daily Conversion Log</h3>
          <div className={styles["campaignTableWrap"]}>
            <table className={styles["campaignTable"]}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Landing</th>
                  <th>HE</th>
                  <th>Non-HE</th>
                  <th>JazzCash paywall</th>
                  <th>MPIN</th>
                  <th>Success</th>
                  <th>Failure</th>
                  <th>Failure reasons</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className={styles["dateCell"]}>
                      {selectedId
                        ? "No log rows loaded yet. Choose a date range and click View Logs."
                        : "Select a campaign name, then click View Logs."}
                    </td>
                  </tr>
                ) : (
                  logs.map((row) => (
                    <tr key={row.date}>
                      <td className={styles["dateCell"]}>{row.date}</td>
                      <td>{row.landingTraffic}</td>
                      <td>{row.heTraffic}</td>
                      <td>{row.nonHeTraffic}</td>
                      <td>{row.jazzcashPaywallTraffic}</td>
                      <td>{row.mpinCount}</td>
                      <td>{row.successCount}</td>
                      <td>{row.failureCount}</td>
                      <td className={styles["dateCell"]}>
                        {formatFailureReasons(row.failureReasons)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
