import { createJiti } from "jiti";

const args = process.argv.slice(2);
const apiKey = args.length ? process.env.THEBE_BENCHMARK_API_KEY : undefined;
// Keep credentials out of worker environments, including the optional sampling key.
for (const name of Object.keys(process.env)) {
  if (!["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot"].includes(name))
    delete process.env[name];
}
if (
  args.length &&
  (args.length !== 2 || args[0] !== "--live" || !apiKey?.trim())
) {
  console.error(
    "Run npm run benchmark:orchestration [-- --live MODEL]. Live runs require THEBE_BENCHMARK_API_KEY."
  );
  process.exitCode = 2;
} else {
  const { runBenchmark } = await createJiti(import.meta.url, {
    fsCache: false,
  }).import("../src/testing/orchestration/benchmark.ts");
  const live = args.length ? { model: args[1], apiKey } : undefined;
  const report = await runBenchmark(live);
  console.log(JSON.stringify(report, null, 2));
  if (report.samples.some((row) => !row.passed)) process.exitCode = 1;
}
