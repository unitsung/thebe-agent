import { createJiti } from "jiti";

const args = process.argv.slice(2);
const paired = args.length === 1 && args[0] === "--paired";
const apiKey = args.length ? process.env.THEBE_BENCHMARK_API_KEY : undefined;
// Keep credentials out of worker environments, including the optional sampling key.
for (const name of Object.keys(process.env)) {
  if (!["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot"].includes(name))
    delete process.env[name];
}
const catalog = args.length === 2 && args[0] === "--live";
const endpoint =
  args.length === 3 && args[0] === "--live-completions" && URL.canParse(args[2])
    ? new URL(args[2])
    : undefined;
const compatible =
  endpoint &&
  !endpoint.username &&
  !endpoint.password &&
  !endpoint.search &&
  !endpoint.hash &&
  (endpoint.protocol === "https:" ||
    (endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)));
if (
  args.length &&
  !paired &&
  ((!catalog && !compatible) || !apiKey?.trim() || !args[1]?.trim())
) {
  console.error(
    "Run npm run benchmark:orchestration [-- --paired | --live MODEL | --live-completions MODEL BASE_URL]. Live runs require THEBE_BENCHMARK_API_KEY."
  );
  process.exitCode = 2;
} else {
  const { runBenchmark, runPairedBenchmark } = await createJiti(
    import.meta.url,
    {
      fsCache: false,
    }
  ).import("../tests/support/orchestration/benchmark.ts");
  const live =
    catalog || compatible
      ? {
          model: args[1],
          apiKey,
          completionsBaseUrl: endpoint?.href.replace(/\/$/, ""),
        }
      : undefined;
  const report = paired ? await runPairedBenchmark() : await runBenchmark(live);
  console.log(JSON.stringify(report, null, 2));
  if (report.samples.some((row) => !row.passed)) process.exitCode = 1;
}
