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
  { key: "utm", hint: "Traffic source tag", example: "T" },
  { key: "package", hint: "Plan / package id", example: "2" },
  { key: "parameter", hint: "Offer / creative code", example: "20percentoff" },
  { key: "payment", hint: "Payment rail", example: "jazzcash" },
  { key: "he", hint: "Header enrichment flag", example: "1" },
  { key: "utm_campaign", hint: "Campaign name in ads", example: "tiktok_yearly" },
  { key: "utm_content", hint: "Ad creative variant", example: "creative_a" },
  { key: "ttclid", hint: "TikTok click id", example: "" },
] as const;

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

function keyHint(key: string): string {
  return SUGGESTED_KEYS.find((item) => item.key === key)?.hint ?? "Custom query parameter";
}

function keyExample(key: string): string {
  return SUGGESTED_KEYS.find((item) => item.key === key)?.example ?? "value";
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
      const url = new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, "https://skillup.invalid");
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

type Props = Readonly<{
  canManage: boolean;
  onCampaignFilterChange: (campaign: AdminCampaign | null) => void;
}>;

export function CampaignManager({ canManage, onCampaignFilterChange }: Props) {
  const [items, setItems] = useState<readonly AdminCampaign[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [landingPageUrl, setLandingPageUrl] = useState(
    "https://skillupshop.codistan.org/landing2",
  );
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

  const unusedSuggestedKeys = useMemo(() => {
    const used = new Set(attributes.map((item) => item.key.trim()).filter(Boolean));
    return SUGGESTED_KEYS.filter((item) => !used.has(item.key));
  }, [attributes]);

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
    setName("");
    setLandingPageUrl("https://skillupshop.codistan.org/landing2");
    setAttributes(defaultAttributes());
    setCopied(false);
  }, []);

  const loadCampaigns = useCallback(async () => {
    const response = await requestJson<Readonly<{ items: readonly AdminCampaign[] }>>(
      "/admin/campaigns",
    );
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

  function addAttribute(preferredKey = ""): void {
    if (attributes.length >= SLOT_COUNT || !canManage) return;
    const nextKey =
      preferredKey ||
      unusedSuggestedKeys[0]?.key ||
      "";
    setAttributes((current) => [...current, { key: nextKey, value: "" }]);
  }

  function removeAttribute(index: number): void {
    setAttributes((current) => {
      if (current.length <= 1) return [{ key: "", value: "" }];
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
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
      const next = await loadCampaigns();
      setSelectedId(response.campaign.id);
      setEditingId(response.campaign.id);
      setName(response.campaign.name);
      setLandingPageUrl(response.campaign.landingPageUrl);
      setAttributes(normalizeAttributes(response.campaign.attributes));
      setMessage(
        editingId
          ? "Campaign updated. Tracking URL regenerated."
          : "Campaign saved. Tracking URL is ready to copy.",
      );
      if (!next.some((item) => item.id === response.campaign.id)) {
        setSelectedId(response.campaign.id);
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(campaign: AdminCampaign): void {
    setEditingId(campaign.id);
    setSelectedId(campaign.id);
    setName(campaign.name);
    setLandingPageUrl(campaign.landingPageUrl);
    setAttributes(normalizeAttributes(campaign.attributes));
    setMessage(null);
    setError(null);
    setCopied(false);
  }

  async function archiveSelected(): Promise<void> {
    if (!selectedId || !canManage) return;
    setBusy(true);
    setError(null);
    try {
      await requestJson(`/admin/campaigns/${selectedId}/archive`, { method: "POST", body: "{}" });
      setMessage("Campaign archived.");
      resetForm();
      setSelectedId("");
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
      setError("Select a saved campaign before loading daily logs.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const from = new Date(`${logFrom}T00:00:00+05:00`);
      const to = new Date(`${logTo}T00:00:00+05:00`);
      to.setDate(to.getDate() + 1);
      const response = await requestJson<
        Readonly<{ rows: readonly DailyLogRow[]; campaign: AdminCampaign }>
      >(
        `/admin/campaigns/${selectedId}/daily-logs?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
      );
      setLogs(response.rows);
      setMessage(`Loaded ${String(response.rows.length)} day(s) for ${response.campaign.name}.`);
    } catch (logError) {
      setError(logError instanceof Error ? logError.message : "Daily logs failed to load.");
    } finally {
      setBusy(false);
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
    <section className={styles["campaignBuilder"]} aria-labelledby="campaign-builder-title">
      <div className={styles["campaignBuilderHeader"]}>
        <div>
          <h2 id="campaign-builder-title">Campaign attributes &amp; URL generator</h2>
          <p className={styles["hint"]}>
            Build a tracking link from a landing page plus query parameters. Saved campaigns power
            daily logs and reporting filters.
          </p>
        </div>
        <div className={styles["campaignHeaderActions"]}>
          <div className={styles["campaignMetaChips"]}>
            <span className={styles["campaignChip"]}>
              <strong>{String(filled.length)}</strong> active params
            </span>
            <span className={styles["campaignChip"]}>
              <strong>{String(items.length)}</strong> saved
            </span>
          </div>
          {canManage ? (
            <button type="button" className={styles["secondary"]} onClick={resetForm} disabled={busy}>
              New campaign
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className={styles["error"]} role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className={styles["message"]} role="status">
          {message}
        </p>
      ) : null}

      <div className={styles["campaignBuilderGrid"]}>
        <form className={styles["campaignForm"]} onSubmit={(event) => void onSave(event)}>
          <div className={styles["campaignFormIntro"]}>
            <h3>{editingId ? "Edit campaign" : "Create campaign"}</h3>
            <p className={styles["hint"]}>
              {editingId
                ? "Update parameters and regenerate the tracking URL."
                : "Name it, set the landing page, then add the query parameters you need."}
            </p>
          </div>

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

          <div className={styles["attributeEditor"]} aria-label="Campaign parameters">
            <div className={styles["attributeEditorHeader"]}>
              <div>
                <h3>URL parameters</h3>
                <p className={styles["hint"]}>
                  Each row becomes <code>?key=value</code> on the tracking link. Up to {SLOT_COUNT}{" "}
                  parameters.
                </p>
              </div>
              {canManage && attributes.length < SLOT_COUNT ? (
                <button
                  type="button"
                  className={styles["secondary"]}
                  disabled={busy}
                  onClick={() => addAttribute()}
                >
                  Add parameter
                </button>
              ) : null}
            </div>

            {unusedSuggestedKeys.length > 0 && canManage ? (
              <div className={styles["attributePresets"]} aria-label="Suggested parameters">
                <span className={styles["attributePresetsLabel"]}>Quick add</span>
                <div className={styles["attributePresetList"]}>
                  {unusedSuggestedKeys.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={styles["attributePreset"]}
                      disabled={busy || attributes.length >= SLOT_COUNT}
                      onClick={() => addAttribute(item.key)}
                      title={item.hint}
                    >
                      {item.key}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className={styles["attributeTable"]}>
              <div className={styles["attributeTableHead"]} aria-hidden="true">
                <span>Parameter</span>
                <span>Value</span>
                <span />
              </div>
              {attributes.map((item, index) => {
                const known = SUGGESTED_KEYS.some((entry) => entry.key === item.key);
                return (
                  <div className={styles["attributeTableRow"]} key={`attr-${String(index)}`}>
                    <label className={styles["attributeField"]}>
                      <span className={styles["srOnly"]}>Parameter {index + 1}</span>
                      <input
                        className={styles["attributeKeyInput"]}
                        list={`campaign-attr-keys-${String(index)}`}
                        value={item.key}
                        onChange={(event) => updateAttribute(index, { key: event.target.value })}
                        placeholder="e.g. utm"
                        disabled={!canManage || busy}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <datalist id={`campaign-attr-keys-${String(index)}`}>
                        {SUGGESTED_KEYS.map((entry) => (
                          <option key={entry.key} value={entry.key}>
                            {entry.hint}
                          </option>
                        ))}
                      </datalist>
                      <small>{known ? keyHint(item.key) : item.key.trim() ? "Custom parameter" : "Type a key or pick a suggestion"}</small>
                    </label>
                    <label className={styles["attributeField"]}>
                      <span className={styles["srOnly"]}>Value {index + 1}</span>
                      <input
                        value={item.value}
                        onChange={(event) => updateAttribute(index, { value: event.target.value })}
                        placeholder={item.key.trim() ? keyExample(item.key) : "e.g. T"}
                        disabled={!canManage || busy}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <small>
                        {item.key.trim() && item.value.trim()
                          ? `${item.key.trim()}=${item.value.trim()}`
                          : "Required to include in the URL"}
                      </small>
                    </label>
                    {canManage ? (
                      <button
                        type="button"
                        className={styles["attributeRemove"]}
                        disabled={busy || attributes.length <= 1}
                        onClick={() => removeAttribute(index)}
                        aria-label={`Remove parameter ${index + 1}`}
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

            {filled.length > 0 ? (
              <div className={styles["attributePreviewChips"]} aria-label="Active parameters preview">
                {filled.map((item) => (
                  <code key={`${item.key}:${item.value}`} className={styles["attributeChip"]}>
                    {item.key.trim()}={item.value.trim()}
                  </code>
                ))}
              </div>
            ) : (
              <p className={styles["attributeEmptyHint"]}>
                Add at least one parameter with both a key and a value to generate a tracking URL.
              </p>
            )}
          </div>

          <div className={styles["generatedUrlCard"]}>
            <div className={styles["generatedUrlBody"]}>
              <span className={styles["generatedLabel"]}>Generated tracking URL</span>
              <code className={styles["generatedUrl"]}>
                {livePreview || "Fill the landing page and parameters to preview the URL"}
              </code>
            </div>
            <button
              type="button"
              className={styles["campaignCsvButton"]}
              disabled={!livePreview}
              onClick={() => void copyUrl(livePreview)}
            >
              {copied ? "Copied" : "Copy URL"}
            </button>
          </div>

          {canManage ? (
            <div className={styles["campaignFormActions"]}>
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
            <p className={styles["hint"]}>Your role can view campaigns but not create or edit them.</p>
          )}
        </form>

        <aside className={styles["campaignLibrary"]}>
          <div className={styles["campaignLibraryHeader"]}>
            <h3>Saved campaigns</h3>
            <p className={styles["hint"]}>
              Select a campaign to edit it and filter the daily logs below.
            </p>
          </div>
          <ul className={styles["campaignList"]}>
            {items.length === 0 ? (
              <li className={styles["campaignEmpty"]}>No campaigns yet. Save one to get started.</li>
            ) : (
              items.map((campaign) => {
                const attrCount = filledAttributes(campaign.attributes).length;
                const isActive = selectedId === campaign.id;
                return (
                  <li key={campaign.id}>
                    <button
                      type="button"
                      className={
                        isActive ? styles["campaignListItemActive"] : styles["campaignListItem"]
                      }
                      onClick={() => startEdit(campaign)}
                    >
                      <div className={styles["campaignListItemTop"]}>
                        <strong>{campaign.name}</strong>
                        <span
                          className={
                            campaign.status === "active"
                              ? styles["statusGood"]
                              : styles["statusWarn"]
                          }
                        >
                          {campaign.status}
                        </span>
                      </div>
                      <span className={styles["campaignListMeta"]}>
                        {String(attrCount)} parameter{attrCount === 1 ? "" : "s"}
                      </span>
                      <span className={styles["campaignListUrl"]}>{campaign.generatedUrl}</span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>
      </div>

      <div className={styles["campaignLogsPanel"]}>
        <div className={styles["campaignToolbar"]}>
          <div>
            <h3>Date-wise campaign logs</h3>
            <p className={styles["hint"]}>
              Filtered by the selected campaign parameters
              {selected ? ` · ${selected.name}` : ""}.
            </p>
          </div>
          <div className={styles["campaignLogControls"]}>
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
              Load logs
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
          <h3 className={styles["campaignBanner"]}>Daily conversion log</h3>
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
                        ? "No log rows loaded yet. Choose a date range and load logs."
                        : "Select a saved campaign, then load logs."}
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
                      <td className={styles["dateCell"]}>{formatFailureReasons(row.failureReasons)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
