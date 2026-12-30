import { describe, expect, it } from "vitest";
import { deterministicDiagnosis } from "../../../../src/agent/capabilities/diagnosis/deterministic.ts";
import type {
  Observation,
  ObservationKind,
} from "../../../../src/agent/capabilities/diagnosis/types.ts";

function observation(
  kind: ObservationKind,
  fact: string,
  severity: Observation["severity"] = "info"
): Observation {
  return {
    id: `obs-${kind}-${fact.length}`,
    kind,
    fact,
    source: "container_inspect",
    observedAt: "2026-12-05T00:00:00.000Z",
    resource: { kind: "container", id: "ctr-1", provider: "arcane" },
    severity,
  };
}

const resource = {
  kind: "container" as const,
  id: "ctr-1",
  name: "autobangumi",
  provider: "arcane" as const,
};

describe("deterministic container diagnosis", () => {
  it("keeps a running container healthy even when the host summary counts 0 exited", () => {
    const result = deterministicDiagnosis({
      resource,
      observations: [
        observation("state", "Container autobangumi is running."),
        observation(
          "host",
          "Host has 40 containers (40 running, 0 exited, 0 paused)."
        ),
        observation("network", "Published ports: 7892->7892/tcp."),
      ],
    });

    expect(result.diagnosis.code).toBe("running_healthy");
    expect(result.diagnosis.confidence).toBe("medium");
    expect(result.recommendations.some((item) => item.kind === "write")).toBe(
      false
    );
  });

  it("reports an exited container from its own state fact", () => {
    const result = deterministicDiagnosis({
      resource: { ...resource, name: "emby" },
      observations: [
        observation("state", "Container emby is exited.", "error"),
        observation(
          "host",
          "Host has 4 containers (3 running, 1 exited, 0 paused)."
        ),
      ],
    });

    expect(result.diagnosis.code).toBe("container_exited");
    expect(
      result.recommendations.some((item) => item.id === "rec-restart")
    ).toBe(true);
  });

  it("reads unhealthy from health rather than a log line that merely says healthy", () => {
    const result = deterministicDiagnosis({
      resource,
      observations: [
        observation("state", "Container autobangumi is running."),
        observation("health", "Container health is unhealthy.", "error"),
      ],
    });

    expect(result.diagnosis.code).toBe("container_unhealthy");
  });

  it("does not call a container running when only log text mentions errors", () => {
    const result = deterministicDiagnosis({
      resource,
      observations: [
        observation(
          "error",
          "container_inspect failed: Arcane HTTP 404",
          "error"
        ),
        observation(
          "logs",
          "Recent logs contain 1 error-like lines. Last: Failed to stream container logs: No such container",
          "error"
        ),
      ],
    });

    expect(result.diagnosis.code).toBe("unknown_degraded");
    expect(result.recommendations.some((item) => item.kind === "write")).toBe(
      false
    );
  });

  it.each([
    ["exited", "out of memory", "oom_killed"],
    ["dead", "no space left on device", "disk_full"],
  ])("withholds restart for %s when logs report %s", (state, logs, code) => {
    const result = deterministicDiagnosis({
      resource,
      observations: [
        observation("state", "Container is " + state + ".", "error"),
        observation("logs", logs, "error"),
      ],
    });
    expect(result.diagnosis.code).toBe(code);
    expect(result.recommendations.some((item) => item.kind === "write")).toBe(
      false
    );
  });

  it("reads OOM only from the log fact, not from configuration text", () => {
    const clean = deterministicDiagnosis({
      resource,
      observations: [
        observation("state", "Container autobangumi is running."),
        observation("config", "Command: oom-guard --watch", "info"),
      ],
    });
    expect(clean.diagnosis.code).toBe("running_healthy");

    const oom = deterministicDiagnosis({
      resource,
      observations: [
        observation("state", "Container autobangumi is running."),
        observation(
          "logs",
          "Recent logs contain 1 error-like lines. Last: killed",
          "error"
        ),
      ],
    });
    expect(oom.diagnosis.code).toBe("oom_killed");
  });
});
