import { it, expect } from "vitest";
import {
  inspectionTarget,
  inspectionInput,
} from "../admin/pages/operations/inspection-input.ts";
const target = {
  instanceId: "ins_a",
  connectionRevision: "rev_new",
  serviceType: "local",
  displayName: "NAS",
  capabilities: ["storage_space"],
};
it("requires a supported native binding, preserves the title and checks recovery", () => {
  expect(inspectionTarget({ ...target, serviceType: "mcp" })).toBeUndefined();
  const data = new FormData();
  for (const [key, value] of Object.entries({
    title: "NAS",
    alert: "10",
    recover: "5",
    checks: "3",
    interval: "20",
  }))
    data.set(key, value);
  expect(() => inspectionInput(target, data)).toThrow(/Recovery/);
  data.set("recover", "20");
  expect(inspectionInput(target, data)).toMatchObject({
    title: "NAS",
    intervalMinutes: 20,
    recipe: {
      capability: "storage_space",
      connectionRevision: "rev_new",
      alertBelowPercent: 10,
      recoverAtPercent: 20,
      consecutiveChecks: 3,
    },
  });
});
it("keeps an existing cron and uses the refreshed revision on explicit rebind", () => {
  const next = {
    ...target,
    serviceType: "aria2",
    capabilities: ["download_list"],
  };
  const data = new FormData();
  data.set("title", "updated");
  const current = {
    ...inspectionInput(next, data),
    cron: "0 12 * * *",
    timeZone: "Asia/Shanghai",
    id: "test",
    enabled: false,
    createdAt: "",
    updatedAt: "",
  };
  const row = inspectionInput(next, data, {
    ...current,
    recipe: { ...current.recipe, connectionRevision: "rev_old" },
  });
  expect(row).toMatchObject({
    title: "updated",
    cron: current.cron,
    timeZone: current.timeZone,
    startAt: current.startAt,
    recipe: { connectionRevision: "rev_new" },
  });
  expect(row.intervalMinutes).toBeUndefined();
});
