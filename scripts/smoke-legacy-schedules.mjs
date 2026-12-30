import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  coreEnv,
  findFreePort,
  makeTempDirs,
  startCore,
  stopCore,
} from "./smoke.mjs";

const dirs = makeTempDirs("thebe-legacy-schedules-");
const token = crypto.randomUUID();
const env = coreEnv({
  dirs,
  token,
  port: await findFreePort(),
  baseEnv: { PATH: process.env.PATH },
});
const start = () => startCore({ dist: "dist", env, timeoutMs: 30_000 });
let core;
try {
  const release = "fde1dd5f19eda579acc1d32fab994145a8022f7f";
  for (const file of ["api.ts", "status.ts"]) {
    writeFileSync(
      join(dirs.root, file),
      execFileSync("git", ["show", `${release}:web/admin/shared/${file}`])
    );
  }
  execFileSync(process.execPath, [
    "node_modules/typescript/bin/tsc",
    "--ignoreConfig",
    "--noCheck",
    "--rewriteRelativeImportExtensions",
    "--target",
    "es2023",
    "--module",
    "esnext",
    join(dirs.root, "api.ts"),
    join(dirs.root, "status.ts"),
  ]);
  const { request } = await import(pathToFileURL(join(dirs.root, "api.js")));
  const { loadAdminStatus } = await import(
    pathToFileURL(join(dirs.root, "status.js"))
  );
  writeFileSync(
    join(dirs.config, "config.json"),
    JSON.stringify({
      storage: {
        backends: [{ id: "disk", type: "local", roots: [dirs.workspace] }],
      },
    })
  );
  core = await start();
  const api = (path, method, body) =>
    request(token, core.baseUrl + path, method, body);
  const list = "/v1/schedules";
  const recipes = list + "?kind=recipe";
  const legacy = async (failSkills = false) => {
    const { schedules, errors } = await loadAdminStatus((path) =>
      api(failSkills && path === "/v1/skills" ? "/v1/missing" : path)
    );
    if (failSkills)
      assert.ok(errors.some((error) => error.startsWith("/v1/skills ")));
    assert.ok(Array.isArray(schedules), errors.join("\n"));
    return schedules.map(({ id, title, goal, nextRunAt }) => ({
      id,
      title,
      goal,
      nextRunAt,
    }));
  };
  assert.deepEqual(await legacy(), []);
  assert.deepEqual((await api(recipes)).schedules, []);
  const startAt = "2099-01-01T00:00:00.000Z";
  const cadence = { startAt, intervalMinutes: 60 };
  const input = { ...cadence, title: "Morning", goal: "Check health" };
  const { id } = await api(list, "POST", input);
  const { instanceId, connectionRevision } = (
    await api("/v1/instances")
  ).instances.find((row) => row.serviceType === "local");
  const inspection = {
    ...cadence,
    kind: "recipe",
    title: "Capacity",
    recipe: {
      instanceId,
      connectionRevision,
      capability: "storage_space",
      contract: "inspection.v1",
      assertion: "no_anomalies",
      alertBelowPercent: 10,
      recoverAtPercent: 20,
      consecutiveChecks: 2,
    },
  };
  const created = await api(list, "POST", inspection);
  async function verify(title, inspectionTitle, failSkills = false) {
    assert.deepEqual(await legacy(failSkills), [
      { id, title, goal: input.goal, nextRunAt: startAt },
    ]);
    const { schedules } = await api(recipes);
    assert.equal(schedules.length, 1);
    assert.equal(schedules[0].id, created.id);
    assert.equal(schedules[0].title, inspectionTitle);
    assert.equal(schedules[0].nextRunAt, startAt);
  }
  await verify("Morning", "Capacity");
  const removed = await api(list, "POST", { ...inspection, title: "Obsolete" });
  const missing = list + "/" + removed.id;
  await api(missing, "DELETE");
  await Promise.all([
    assert.rejects(request("invalid", core.baseUrl + recipes), { status: 401 }),
    assert.rejects(api(missing), { status: 404 }),
    verify("Morning", "Capacity", true),
  ]);
  await api(list + "/" + id, "PUT", { ...input, title: "Evening" });
  await api(list + "/" + created.id, "PUT", { ...inspection, title: "Disk" });
  await verify("Evening", "Disk");
  await stopCore(core);
  core = undefined;
  core = await start();
  await verify("Evening", "Disk");
  console.log(
    "PASS v0.1.2 schedules: empty, mixed, failed reads, rename, restart, next run"
  );
} finally {
  if (core) await stopCore(core);
  rmSync(dirs.root, { recursive: true, force: true });
}
