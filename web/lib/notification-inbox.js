const ticketAlerts = {
  attention: "attention",
  blocked: "attention",
  failed: "failed",
};

export function notificationInbox({ permissions, activity, tickets }) {
  const rows = [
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
        kind: ticketAlerts[stage],
        title: ticket.title,
        description: execution?.attention?.detail,
        at: execution?.updatedAt ?? ticket.createdAt,
        linkId: ticket.id,
      })),
  ].sort(
    (a, b) =>
      (b.at ?? "").localeCompare(a.at ?? "") || a.key.localeCompare(b.key)
  );
  const seen = new Set();
  return rows.filter(({ key }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function loadNotificationInbox(client) {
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
