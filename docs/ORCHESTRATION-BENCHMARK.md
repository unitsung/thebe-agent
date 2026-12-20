# Orchestration benchmarks

## Read-only inspections

Run from the Core repository with development dependencies installed.

```sh
mkdir -p .build/verification/orchestration
npm run --silent benchmark:orchestration > .build/verification/orchestration/offline.json
```

The offline run needs no NAS, model key or network. It runs 12 samples.
A failed sample sets exit code 1 after the report is written. The benchmark
does not change Core settings, default runtimes or plugin selection.

### Scope

Each scenario runs on both Pi paths. The starting path rotates. Every
sample gets a fresh Pi Agent loop, the same task and model, and a fresh
copy of the same fixture. The model chooses sources and returns JSON.

| Path       | Execution                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `direct`   | The model calls Core's `container_inspect`, `container_list` or `download_list` through fixture bindings and follows page offsets. |
| `codemode` | Pi's `CodemodeSandbox` runs the paging program in QuickJS.                                                                         |

Both paths call the same read tools and keep status evidence from
every page. The fixed Code Mode program combines pages by instance, keeps
all findings and merges coverage flags. It clears `truncated_paginated`
only once it has exhausted the returned offsets. The model selects instance IDs from a fixed inventory. The
host compiles a reviewed program using only inventory constants. Neither
path accepts executable model text. The benchmark excludes experimental
DSH support and does not load its PTC worker. Full production session startup,
discovery, free-form code generation and real NAS latency are outside the
measurement.

Fixture version 1 includes one container state lookup and five inspections
of containers and downloads on two simulated NAS hosts. The inspections
cover healthy data, pagination, duplicate names and resource IDs across
hosts, verified empty results and one offline downloader. Each host has
its own providers and session references. Stable fixture aliases replace
random download references after host validation. These bindings are
local to this benchmark and imply no native multi-host routing support.

The model must return an array with one record per instance. An example
record is `{"instanceId":"a-containers","status":"online","findings":[]}`.
Status is `online`, `offline` or `checked_empty`. Each finding has `id`
and `state`. The single lookup reports even a healthy result. Joint
inspections report anomalies only. The runner requires evidence for all
sources and advertised offsets. A separate process holds expected facts
and checks exact findings, identity, source coverage and duplicates.

### Boundaries

The only host calls are the listed reads. The CLI clears inherited
credentials before loading the model driver. Pi scripts have no Node
globals, model helpers or network tools.
The fixed program and validated source selection are required on every
platform. These checks do not establish safe execution of arbitrary
untrusted programs or change the [production sandbox](SANDBOX.md).

Each sample allows 12 fixture reads and eight model requests, with 2,048
output tokens requested per model call. Programs have three seconds each.
The overall sample deadline is ten seconds offline and 60 seconds live.
Final JSON submissions are limited to 32,768 characters.

### Optional live sampling

Live sampling sends synthetic task data to the selected provider and can incur
charges. Supply `THEBE_BENCHMARK_API_KEY` through the operator environment.
Select one OpenAI chat model in the installed Pi catalog for the entire run.

```sh
npm run --silent benchmark:orchestration -- --live "$MODEL" > .build/verification/orchestration/live.json
```

For a Chat Completions gateway, use a key issued for that endpoint and a
base URL ending at the API root (for example `http://127.0.0.1:3425/v1`).
The CLI accepts HTTPS or loopback HTTP and rejects URL credentials, query
strings and fragments. The compatible path has no catalog price. Cache reads
come from `prompt_tokens_details.cached_tokens` or `prompt_cache_hit_tokens`.

```sh
npm run --silent benchmark:orchestration -- --live-completions "$MODEL" "$BASE_URL" > .build/verification/orchestration/gateway.json
```

Protocol version 2 makes the stopping rule, single lookup and JSON format
explicit. Pair samples from the same protocol version and deadline. Check
`stopReason` and `failure` separately. An `output_limit` means Pi reported
a truncated answer. The sample still fails even when all pages were read.

The report contains only fixed labels, counts and measurements. Each
sample records the requested model, fixture and path, verdict, missing
anomalies, model calls, model-visible tool calls, underlying fixture
reads (`toolCalls`) and elapsed milliseconds from prompt setup to final
answer. Oracle time is excluded. The common requested cache retention is
`none`. Actual provider caching can vary. Check observed cache reads before
comparing samples.

Input tokens include cached input. Cache reads and writes are reported
separately when supplied. A missing field in any round makes that total
`null`. Offline token counts and costs remain `null`. Live USD estimates
use Pi's model catalog and measured usage. Summary cost per success
includes failed attempts in the numerator and is `null` with incomplete
costs or no successes. Accuracy is the fraction of samples passing all
checks. Miss rate is missed anomalies divided by expected anomalies, or
`null` for no anomalies. Offline timing includes simulated model turns.
A single run cannot establish provider savings or justify changes to
orchestration defaults.

## Placement benchmark

Run from the Core checkout with a fresh output path.

```sh
placement_report=$(mktemp /tmp/thebe-placement.XXXXXX)
THEBE_PLACEMENT_BENCHMARK="$placement_report" npm test -- tests/delivery/http/routes/work/tickets.test.ts -t 'keeps placement intent'
cat "$placement_report"
```

The same Ticket HTTP fixtures exercise matching and mismatched destination
digests, restart during copy, and stop during copy in both arms. The second
arm adds a read-only Ticket reviewer to the existing execution. Both arms
use the scripted fake model, simulated provider, and the digest of the same
`media-acquire` Skill. Each JSON line records the fixture, model, executor
count, independent verification, unsupported claims, duplicate copy
requests, elapsed wall time, and estimated background tokens. These runs
measure the fixture behavior. Real model quality and NAS latency require
separate measurements.
