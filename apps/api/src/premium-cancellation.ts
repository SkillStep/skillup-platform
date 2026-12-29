import { createHash } from "node:crypto";

import type { PoolClient } from "pg";

import type { ApiConfig } from "./config.js";
import {
  type ExternalPaymentClient,
  ExternalPaymentRequestError,
  type ExternalPaymentStatus,
  type ExternalSubscription,
} from "./external-payment-client.js";
import { digispherePlanCodeForLocal } from "./payment-service-plan-catalog.js";

type Client = Pick<ExternalPaymentClient, "getStatus" | "cancelSubscription">;

export class CancellationUnavailable extends Error {
  readonly statusCode = 503;

  constructor() {
    super("Cancellation could not be verified. Please retry.");
  }
}

function isOpen(status: string | null): boolean {
  return status !== null && status !== "expired" && status !== "canceled";
}

// The service issues a new subscription ID on resubscribe. A confirmed cancellation
// must remain terminal for the original ID, even if a delayed status read arrives.
function subscriptionKey(userId: string, id: string): string {
  return createHash("sha256")
    .update(JSON.stringify([userId, id]))
    .digest("hex");
}

export async function cancelledBefore(
  connection: PoolClient,
  userId: string,
  id: string,
): Promise<boolean> {
  const result = await connection.query(
    `select 1 from commercial_events
      where user_id = $1 and event_name = 'premium_unsubscribed'
        and properties->>'subscriptionKey' = $2 limit 1`,
    [userId, subscriptionKey(userId, id)],
  );
  return result.rows.length > 0;
}

function planFor(
  config: ApiConfig,
  item: ExternalSubscription,
): "premium-monthly" | "premium-yearly" {
  const plan = item.interval === "monthly" ? "premium-monthly" : "premium-yearly";
  if (
    item.interval === "weekly" ||
    item.currency !== "PKR" ||
    item.plan_code !== digispherePlanCodeForLocal(config, plan)
  ) {
    throw new CancellationUnavailable();
  }
  return plan;
}

function openSubscriptions(config: ApiConfig, status: ExternalPaymentStatus) {
  const open = status.subscriptions.filter((s) => isOpen(s.status));
  if (
    open.length > 5 ||
    new Set(open.map((s) => s.id)).size !== open.length ||
    (!open.length && (status.alreadySubscribed || isOpen(status.status.subscription_status)))
  ) {
    throw new CancellationUnavailable();
  }
  for (const item of open) planFor(config, item);
  return open;
}

export async function remotePremiumPlan(config: ApiConfig, client: Client, userId: string) {
  try {
    const [item] = openSubscriptions(config, await client.getStatus(userId));
    return item ? planFor(config, item) : null;
  } catch {
    throw new CancellationUnavailable();
  }
}

export async function cancelAtProvider(config: ApiConfig, client: Client, userId: string) {
  // Never take a subscription ID from the browser. Complete bounded network calls
  // before acquiring database locks. A retry re-reads the provider after any failure.
  try {
    const before = await client.getStatus(userId);
    const targets = openSubscriptions(config, before);
    for (const target of targets) {
      try {
        await client.cancelSubscription(target.id);
      } catch (error) {
        // A concurrent cancellation can return 404. Only the readback proves success.
        if (!(error instanceof ExternalPaymentRequestError) || error.statusCode !== 404)
          throw error;
      }
    }
    const after = targets.length ? await client.getStatus(userId) : before;
    if (openSubscriptions(config, after).length) throw new CancellationUnavailable();
    const closed = new Set(after.subscriptions.filter((s) => !isOpen(s.status)).map((s) => s.id));
    if (targets.some((s) => !closed.has(s.id))) throw new CancellationUnavailable();
    return { targets, closed };
  } catch {
    throw new CancellationUnavailable();
  }
}

export async function recordCancellation(
  connection: PoolClient,
  userId: string,
  proof: Awaited<ReturnType<typeof cancelAtProvider>> | null,
): Promise<boolean> {
  // Use the same lock order as webhook and status reconciliation.
  if (proof) {
    await connection.query(
      "insert into payment_service_subscription_state (user_id) values ($1) on conflict do nothing",
      [userId],
    );
  }
  const { rows } = await connection.query<{
    external_subscription_id: string | null;
    subscription_status: string | null;
  }>(
    `select external_subscription_id, subscription_status
       from payment_service_subscription_state where user_id = $1 for update`,
    [userId],
  );
  const current = rows[0];
  const ids = new Set(proof?.targets.map((s) => s.id));
  if (current && isOpen(current.subscription_status)) {
    if (!current.external_subscription_id || !proof?.closed.has(current.external_subscription_id)) {
      throw new CancellationUnavailable();
    }
    ids.add(current.external_subscription_id);
  }
  let recorded = false;
  for (const id of ids) {
    if (await cancelledBefore(connection, userId, id)) continue;
    await connection.query(
      `insert into commercial_events (user_id, event_name, properties)
       values ($1, 'premium_unsubscribed', jsonb_build_object('subscriptionKey', $2::text))`,
      [userId, subscriptionKey(userId, id)],
    );
    recorded = true;
  }
  if (recorded) {
    await connection.query(
      `update payment_service_subscription_state
          set subscription_status = 'canceled', next_due_at = null, last_synced_at = now()
        where user_id = $1`,
      [userId],
    );
  }
  return recorded;
}
