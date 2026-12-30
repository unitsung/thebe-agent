import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function grade(scenario: string, submission: unknown) {
  const verdict = execFileSync(
    process.execPath,
    [fileURLToPath(new URL("./oracle.ts", import.meta.url)), scenario],
    {
      env: {},
      input: JSON.stringify(submission ?? null),
      timeout: 3000,
      killSignal: "SIGKILL",
      encoding: "utf8",
    }
  );
  return JSON.parse(verdict) as {
    passed: boolean;
    missed: number;
    anomalies: number;
    duplicates: number;
    falsePositives: number;
    missingCoverage: number;
    unavailableSources: number;
    unavailableAnomalies: number;
  };
}
