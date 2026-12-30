import { it, expect } from "vitest";
import {
  canRequestRestart,
  diagnosticAdvice,
  readIncidents,
  requestRestartApproval,
  recoveryStatus,
  restartStatus,
} from "../admin/pages/operations/incident-history.ts";

const opening = {
  ticketId: "0123456789abcdef0123456789abcdef",
  openedAt: "2026-12-30T01:00:00.000Z",
  kind: "anomaly" as const,
  checked: 2,
  anomalies: 1,
};

it("distinguishes active and unverified incidents from confirmed recovery", async () => {
  const rows = await readIncidents(async (path) => {
    expect(path).toBe("/v1/schedules/plan%2F1/incidents");
    return {
      items: [
        { ...opening, state: "active" },
        { ...opening, state: "unverified" },
        {
          ...opening,
          state: "recovered",
          recoveredAt: "2026-12-30T01:05:00.000Z",
        },
      ],
    };
  }, "plan/1");
  expect(rows.map(recoveryStatus)).toEqual([
    "Incident still active",
    "Recovery unverified",
    "Recovery confirmed",
  ]);
  expect(recoveryStatus(undefined)).toBe("Recovery unverified");
});

it("requires a recovery timestamp and rejects missing history", async () => {
  for (const items of [
    null,
    [{ ...opening, state: "recovered" }],
    [
      {
        ...opening,
        state: "active",
        diagnosis: { resource: "private-log", code: "disk_full" },
      },
    ],
  ]) {
    await expect(
      readIncidents(async () => ({ items }), "plan")
    ).rejects.toThrow();
  }
  expect(await readIncidents(async () => ({ items: [] }), "plan")).toEqual([]);
});

it("keeps provider text and unsupported diagnosis codes out of advice", () => {
  expect(diagnosticAdvice("oom_killed")).toContain("memory limits");
  expect(diagnosticAdvice("disk_full")).toContain("free space");
  expect(diagnosticAdvice("private-log")).toBeUndefined();
  expect(diagnosticAdvice("__proto__")).toBeUndefined();
});

const active = {
  ...opening,
  state: "active" as const,
  diagnosis: {
    resource: "cafebabe".repeat(4),
    code: "container_unhealthy" as const,
    restartSuggested: true,
  },
};
const restart = {
  approvalId: "44556677-1234-4000-a444-001122334455",
  status: "pending" as const,
};

it("offers approval only for an active matching ticket's primary restart suggestion", () => {
  const id = active.ticketId;
  expect(canRequestRestart(active, id)).toBe(true);
  expect(canRequestRestart(active, "a".repeat(32))).toBe(false);
  expect(canRequestRestart({ ...active, state: "recovered" }, id)).toBe(false);
  expect(canRequestRestart({ ...active, restart }, id)).toBe(false);
  expect(
    canRequestRestart(
      {
        ...active,
        diagnosis: { ...active.diagnosis, restartSuggested: false },
        additionalDiagnoses: [active.diagnosis],
      },
      id
    )
  ).toBe(false);
});

it("requests approval by ticket ID without sending a resource or granting approval", async () => {
  const response = await requestRestartApproval(
    async (path, method, body) => {
      expect(path).toBe(
        "/v1/schedules/plan%2F2/incidents/" +
          active.ticketId +
          "/request-restart"
      );
      expect(method).toBe("POST");
      expect(body).toEqual({});
      return restart;
    },
    "plan/2",
    active.ticketId
  );
  expect(response).toEqual(restart);
});

it("selects an additional resource for a start without granting approval", async () => {
  const second = {
    ...active.diagnosis,
    code: "container_exited" as const,
    resource: "a".repeat(32),
  };
  const item = { ...active, additionalDiagnoses: [second], restart };
  expect(canRequestRestart(item, active.ticketId, second)).toBe(true);
  await requestRestartApproval(
    async (path, method, body) => {
      expect(path.endsWith("/request-start")).toBe(true);
      expect(method).toBe("POST");
      expect(body).toEqual({ resource: second.resource });
      return { ...restart, operation: "start" };
    },
    "job",
    active.ticketId,
    second.resource,
    true
  );
  expect(
    canRequestRestart(
      {
        ...item,
        additionalRepairs: [
          { ...restart, resource: second.resource, status: "unknown" },
        ],
      },
      active.ticketId,
      second
    )
  ).toBe(false);
});

it("keeps replayed restart outcomes separate from actual recovery", async () => {
  for (const status of [
    "pending",
    "succeeded",
    "rejected",
    "failed",
    "verification_failed",
    "provider_unavailable",
  ] as const) {
    const [item] = await readIncidents(
      async () => ({
        items: [{ ...active, restart: { ...restart, status } }],
      }),
      "plan"
    );
    expect(restartStatus[item!.restart!.status]).toBeTruthy();
    expect(recoveryStatus(item)).toBe("Incident still active");
  }
});

it("validates additional diagnoses and restart responses before showing them", async () => {
  for (const code of ["no_progress", "errored", "low_space"]) {
    expect(diagnosticAdvice(code)).toBeTruthy();
  }
  const second = { ...active.diagnosis, resource: "abcd".repeat(8) };
  const [row] = await readIncidents(
    async () => ({
      items: [{ ...active, additionalDiagnoses: [second] }],
    }),
    "plan"
  );
  expect(row?.additionalDiagnoses).toEqual([second]);
  for (const invalid of [
    { additionalDiagnoses: [{ ...second, resource: "private" }] },
    { additionalDiagnoses: [second, second, second] },
    { restart: { ...restart, status: "__proto__" } },
    { restart: { ...restart, approvalId: "private text" } },
  ]) {
    await expect(
      readIncidents(
        async () => ({
          items: [{ ...active, ...invalid }],
        }),
        "plan"
      )
    ).rejects.toThrow();
  }
  await expect(
    requestRestartApproval(
      async () => ({ ...restart, status: "accepted" }),
      "plan",
      active.ticketId
    )
  ).rejects.toThrow();
});
