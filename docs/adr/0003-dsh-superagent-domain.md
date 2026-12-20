# The DeepSeek Harness superagent bundle informs the domain

Status: Accepted, 2026-11-18.

Before this decision, Thebe let a `Goal` own execution, reports, attention,
watchdog state and API identity. That mixed the work item,
the executor binding, the runtime session, and the user-facing surface. A
review of DeepSeek Harness (DSH), its separate `dsh-superagent-prototype`
bundle, Pi, OpenAI, Anthropic, Grok Bot, Dots, OpenManus, OpenHands, Deep Agents,
and 2026 papers found no single mature public specification for a complete
super-agent. The best-quality complete public domain model is the DSH superagent
bundle's model; the best-quality public worker isolation is Claude Code's
subagent model; OpenAI's `RunState` and Sandbox Agents provide the strongest
approval and workspace constraints.

We adopt **one domain vocabulary only**, derived from that reference bundle.
DSH itself names the runtime, not a second domain model. `Ticket` is the
authorized work item. `Assignment` is the durable binding of a Ticket to one
`Executor` instance. `Report` and `Attention` belong to the domain; the
Executor's runtime state is not the domain state. A Ticket may have several
Assignments over time; a retry ends the current Assignment and creates a new
one. The existing Goal loop becomes the first Executor implementation and is
not a domain object, API resource, or UI concept.

DeepSeek Harness supplies the default implemented runtime. Pi remains the
compatibility runtime. OpenAI, Anthropic, Claude Code, and the papers are
implementation quality constraints, not additional domain models.
Claude Code's subagent semantics are the quality bar for Executor isolation:
fresh context, explicit tool subset, independent permissions, bounded turns,
background execution where appropriate, optional worktree isolation, and only
the final report returned to the coordinator. OpenAI's paused-run behavior is
the quality bar for approvals: a pending approval is a resumable state, not a
new task.

**Consequences:** this is a breaking domain migration. `/v1/goals` and Goal
screens are migration-only and must be removed rather than kept as a parallel
model. Existing Tickets gain one Assignment from their legacy Goal. The Goal
implementation may remain temporarily behind the Executor boundary, but no new
Goal vocabulary may enter `CONTEXT.md`, HTTP, MCP, or the App. A compatibility
shim, if needed, must name its removal version and must not own state.
Subscription fan-out follows DSH: every live Ticket subscribed to a Trigger's
Threads receives it as context. The first dispatch durably freezes that
recipient set, including an empty set, before writing Inputs. A retry resumes
the same complete set without duplicating Inputs or adding Tickets created
later. Per-recipient completion is also durable, so pruning a Ticket's bounded
Input history cannot redeliver an old Trigger. Ended Tickets do not receive
asynchronous fan-out. The disposition and Trigger stores share the same
event-time retention boundary, so an out-of-order event cannot become
replayable after its fan-out decision was pruned.

## First workflow and evaluation

Use one existing NAS workflow to validate recovery, approvals, verification,
and reproducible Skill evaluation end to end. Keep one Executor as the
production default and evaluate additional Executors with the same fixtures.
An unresolved external write leaves the Ticket waiting for the person until
Core can verify the outcome or establish that retrying is safe.

### Recovery checks

| Scenario                                              | Observable outcome                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Process stops after dispatch and before the receipt   | On restart, read-back or a provider receipt proves the desired state, and recovery finishes without a second write.                        |
| The provider cannot prove whether the write landed    | An uncertain Report links the available evidence and the Ticket waits for a person. An automatic retry requires evidence that it is safe.  |
| Approval is pending when Core restarts                | The decision remains tied to the same intent. Duplicate decisions cannot dispatch another write, and a stopped Ticket stays stopped.       |
| The operator inspects a final Report                  | A Ticket and Assignment can be linked to approval, dispatch and read-back records. Missing evidence yields an inconclusive verdict.        |
| Single- and multi-Executor runs use the same fixtures | Record verified success, unsupported success claims, duplicate mutations, elapsed time and token use. Production defaults to one Executor. |

Run the [placement benchmark](../ORCHESTRATION-BENCHMARK.md#placement-benchmark)
to compare one and two Executors against the same fixtures.

### References

- [DSH superagent domain reference](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/001-domain.md)
- [DSH superagent execution and restart](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/003-execution.md#restart)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- [Mastra 1.84 release](https://github.com/mastra-ai/mastra/releases/tag/@mastra%2Fcore@1.84.0)
- [OpenAI human-in-the-loop guide](https://openai.github.io/openai-agents-js/guides/human-in-the-loop/)
- [Verification Transport](https://arxiv.org/abs/2611.18471)
- [OpenTelemetry span links](https://opentelemetry.io/docs/specs/otel/trace/api/#specifying-links)
- [GenAI tool conventions](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/execute-tool.md)
- [Architecture evaluation](https://arxiv.org/abs/2611.12953)
- [Agent Skills specification](https://agentskills.io/specification)
