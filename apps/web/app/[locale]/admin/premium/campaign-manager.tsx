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

function emptySlots(): AttributePair[] {
  return Array.from({ length: SLOT_COUNT }, (_, index) => ({
    key: SUGGESTED_KEYS[index] ?? "",
    value: "",
  }));
}

function padSlots(attributes: readonly AttributePair[]): AttributePair[] {
  const next = attributes.slice(0, SLOT_COUNT).map((item) => ({
    key: item.key,
    value: item.value,
  }));
  while (next.length < SLOT_COUNT) next.push({ key: "", value: "" });
  return next;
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
  const filled = attributes.filter((item) => item.key.trim() && item.value.trim());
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
  const [attributes, setAttributes] = useState<AttributePair[]>(emptySlots);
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

  const resetForm = useCallback(() => {
    setEditingId(null);
    setName("");
    setLandingPageUrl("https://skillupshop.codistan.org/landing2");
    setAttributes(emptySlots());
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
        attributes,
      };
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
      setAttributes(padSlots(response.campaign.attributes));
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
    setAttributes(padSlots(campaign.attributes));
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
          <p className={styles["eyebrow"]}>Campaign studio</p>
          <h2 id="campaign-builder-title">Campaign attributes &amp; URL generator</h2>
          <p className={styles["hint"]}>
            Create tracking links with up to eight query attributes. Saved campaigns feed reporting
            filters and date-wise conversion logs without code changes.
          </p>
        </div>
        {canManage ? (
          <button type="button" className={styles["secondary"]} onClick={resetForm} disabled={busy}>
            New campaign
          </button>
        ) : null}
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

          <div className={styles["attributeGrid"]} aria-label="Campaign attributes">
            {attributes.map((item, index) => (
              <div className={styles["attributeRow"]} key={`attr-${String(index)}`}>
                <label>
                  <span>Key {index + 1}</span>
                  <input
                    list={`campaign-attr-keys-${String(index)}`}
                    value={item.key}
                    onChange={(event) => updateAttribute(index, { key: event.target.value })}
                    placeholder={SUGGESTED_KEYS[index] ?? "custom_key"}
                    disabled={!canManage || busy}
                  />
                  <datalist id={`campaign-attr-keys-${String(index)}`}>
                    {SUGGESTED_KEYS.map((key) => (
                      <option key={key} value={key} />
                    ))}
                  </datalist>
                </label>
                <label>
                  <span>Value {index + 1}</span>
                  <input
                    value={item.value}
                    onChange={(event) => updateAttribute(index, { value: event.target.value })}
                    placeholder={
                      index === 0
                        ? "T"
                        : index === 1
                          ? "2"
                          : index === 2
                            ? "20percentoff"
                            : index === 3
                              ? "jazzcash"
                              : ""
                    }
                    disabled={!canManage || busy}
                  />
                </label>
              </div>
            ))}
          </div>

          <div className={styles["generatedUrlCard"]}>
            <div>
              <span className={styles["generatedLabel"]}>Generated tracking URL</span>
              <code className={styles["generatedUrl"]}>{livePreview || "—"}</code>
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
                  className={styles["secondary"]}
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
          <h3>Saved campaigns</h3>
          <p className={styles["hint"]}>
            Selecting a campaign applies its attributes as the reporting filter for logs below.
          </p>
          <ul className={styles["campaignList"]}>
            {items.length === 0 ? (
              <li className={styles["campaignEmpty"]}>No campaigns yet. Save one to get started.</li>
            ) : (
              items.map((campaign) => (
                <li key={campaign.id}>
                  <button
                    type="button"
                    className={
                      selectedId === campaign.id
                        ? styles["campaignListItemActive"]
                        : styles["campaignListItem"]
                    }
                    onClick={() => startEdit(campaign)}
                  >
                    <strong>{campaign.name}</strong>
                    <span>{campaign.generatedUrl}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </aside>
      </div>

      <div className={styles["campaignLogsPanel"]}>
        <div className={styles["campaignToolbar"]}>
          <h3>Date-wise campaign logs</h3>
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
            <button type="button" className={styles["secondary"]} disabled={busy || !selectedId} onClick={() => void loadLogs()}>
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
        <p className={styles["hint"]}>
          Columns: Date | Landing traffic | HE | Non-HE | JazzCash paywall | MPIN | Success |
          Failure | Failure reasons. Filtered by the selected campaign attributes.
        </p>
        <div className={styles["tableWrap"]}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Traffic on Landing Page</th>
                <th>HE Traffic</th>
                <th>Non-HE Traffic</th>
                <th>Traffic on JazzCash Paywall</th>
                <th>MPIN Count</th>
                <th>Success Count</th>
                <th>Failure Count</th>
                <th>Failure Reasons</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={9}>No log rows loaded yet.</td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.date}>
                    <td>{row.date}</td>
                    <td>{row.landingTraffic}</td>
                    <td>{row.heTraffic}</td>
                    <td>{row.nonHeTraffic}</td>
                    <td>{row.jazzcashPaywallTraffic}</td>
                    <td>{row.mpinCount}</td>
                    <td>{row.successCount}</td>
                    <td>{row.failureCount}</td>
                    <td>
                      {row.failureReasons.length === 0
                        ? "—"
                        : row.failureReasons
                            .map((item) => `${item.reason} (${String(item.count)})`)
                            .join("; ")}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
