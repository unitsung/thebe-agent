/** What the push outbox reports; `/v1/health` shows it under `push`. */
export type PushOutboxStatus = {
  /** Notices waiting for the relay, across all devices. */
  pending: number;
  /** Failed attempts in a row since the relay last answered. */
  consecutiveFailures: number;
  /** Notices skipped or given up on, among those remembered. */
  dropped: number;
  /** UTC timestamp for the relay's active daily quota reset. */
  quotaResetsAt?: string;
  lastError?: string;
  lastFailureAt?: string;
  /** UTC timestamp when the relay most recently accepted a notice. */
  lastDeliveredAt?: string;
  lastDrop?: { id: string; reason: string; at: string };
};
