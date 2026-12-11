import type { AgentClient } from "./agent-client.ts";

const ticketAlerts: Record<string, string> = {
  attention: "attention",
  blocked: "attention",
  failed: "failed",
};

export interface InboxPermission {
  id: string;
  title?: string;
  toolName: string;
  argsSummary?: string;
  requestedAt?: string;
  sessionId: string;
  risk?: string;
}

export interface InboxActivity {
  id: string;
  updatedAt?: string;
  approval: { summary?: string; actionId: string };
}

export interface InboxTicketRow {
  ticket: { id: string; title?: string; createdAt?: string };
  stage: string;
  execution?: {
    attention?: { detail?: string };
    updatedAt?: string;
  };
}

export interface InboxSources {
  permissions: InboxPermission[];
  activity: InboxActivity[];
  tickets: InboxTicketRow[];
}

export interface InboxRow {
  key: string;
  kind: string;
  title?: string;
  description?: string;
  at?: string;
  linkId?: string;
  item?: unknown;
}

export function notificationInbox({
  permissions,
  activity,
  tickets,
}: InboxSources): InboxRow[] {
  const rows: InboxRow[] = [
    ...permissions.map((permission) => ({
      key: `runtime:${permission.id}`,
      kind: "runtime",
      title: permission.title ?? permission.toolName,
      description: permission.argsSummary,
      at: permission.requestedAt,
      linkId: permission.sessionId,
      item: permission,
    })),
    ...activity.map((entry) => ({
      key: `activity:${entry.id}`,
      kind: "activity",
      title: entry.approval.summary ?? entry.approval.actionId,
      at: entry.updatedAt,
      linkId: entry.id,
      item: entry.approval,
    })),
    ...tickets
      .filter((row) => ticketAlerts[row.stage])
      .map(({ ticket, stage, execution }) => ({
        key: `ticket:${ticket.id}`,
        kind: ticketAlerts[stage] ?? "attention",
        title: ticket.title,
        description: execution?.attention?.detail,
        at: execution?.updatedAt ?? ticket.createdAt,
        linkId: ticket.id,
      })),
  ].sort(
    (a, b) =>
      (b.at ?? "").localeCompare(a.at ?? "") || a.key.localeCompare(b.key)
  );
  const seen = new Set<string>();
  return rows.filter(({ key }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function loadNotificationInbox(
  client: Pick<
    AgentClient,
    | "listPendingNotificationPermissions"
    | "listActivityApprovals"
    | "listTickets"
  >
): Promise<InboxRow[]> {
  const [permissions, activity, tickets] = await Promise.all([
    client.listPendingNotificationPermissions(),
    client.listActivityApprovals(),
    client.listTickets(),
  ]);
  return notificationInbox({
    permissions: permissions.permissions ?? [],
    activity: activity.items ?? [],
    tickets: tickets.tickets ?? [],
  });
}
