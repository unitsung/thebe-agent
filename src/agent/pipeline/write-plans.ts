import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  expire,
  outcome,
  createWritePlanStore,
  submission,
  resolution,
  selection,
  type Plan,
  type Step,
  type Input,
} from "./write-plan-store.ts";
import type { DownloadProvider } from "../capabilities/pipeline.ts";
import type {
  CustomToolDefinition,
  PermissionRequest,
} from "../runtime/interface.ts";
import {
  hashParameters,
  type createAuditLog,
} from "../security/audit/audit-log.ts";
import { redactToolOutput, summarizeArgs } from "../security/redaction.ts";
import { textResult } from "../tools/tool-support.ts";
import { httpError } from "../types.ts";
import {
  downloadOperation,
  readDownloadOperation,
  dispatchDownloadOperation,
} from "./download-operations.ts";
import type { createDownloadReferences } from "./download-references.ts";

export type WritePlanOwner = { name: string; fingerprint?: string };
function ownerHash(owner: WritePlanOwner) {
  if (!owner.fingerprint) throw httpError(403, "Missing owner identity");
  return hashParameters({ name: owner.name, fingerprint: owner.fingerprint });
}
function visible(plan: Plan, owner: WritePlanOwner) {
  return !plan.ownerHash || plan.ownerHash === ownerHash(owner);
}

function order(steps: Input[]) {
  const remaining = new Map(steps.map((s) => [s.id, s]));
  const ordered: Input[] = [];
  const known = new Set<string>();
  if (remaining.size !== steps.length) throw httpError(400, "Duplicate step");
  while (remaining.size) {
    const ready = [...remaining.values()].filter(
      (step) => step.dependsOn?.every((id) => known.has(id)) ?? true
    );
    if (!ready.length) throw httpError(400, "Invalid dependencies");
    for (const step of ready) {
      known.add(step.id);
      remaining.delete(step.id);
      ordered.push({ ...step, dependsOn: [...new Set(step.dependsOn)].sort() });
    }
  }
  return ordered;
}

function operationFor(step: Input, planId: string) {
  return downloadOperation(step.action, {
    ref: step.ref,
    ...(step.deleteFiles === undefined
      ? {}
      : { deleteFiles: step.deleteFiles }),
    idempotencyKey: planId + "-" + step.id,
  });
}

type Options = {
  dir?: string;
  audit?: ReturnType<typeof createAuditLog>;
  provider?: DownloadProvider;
  references?: ReturnType<typeof createDownloadReferences>;
  now: () => Date;
  checkNotQuiesced: () => void;
  preflight: (sessionId: string, request: PermissionRequest) => Promise<string>;
};

export function createWritePlans(options: Options) {
  const { provider, references, now, dir } = options;
  const { records, save } = createWritePlanStore(dir);
  async function auditDecision(plan: Plan) {
    await options.audit?.append({
      method: "write_plan.resolve",
      sessionId: plan.sessionId,
      identity: plan.decidedBy,
      subjectId: plan.id,
      parameterHash: plan.digest,
      summary: summarizeArgs({
        status: plan.status,
        revision: plan.revision,
        selected: plan.steps.filter((s) => s.selected).map((s) => s.id),
      }),
      result:
        plan.status === "denied"
          ? "denied"
          : plan.status === "succeeded"
            ? "ok"
            : "error",
      responseBytes: 0,
      budgetConsumed: 0,
      redactionFired: false,
    });
  }
  async function authorize(step: Input, sessionId: string, id: string) {
    options.checkNotQuiesced();
    const op = operationFor(step, id);
    const refs = references?.(sessionId);
    const binding = refs?.resolve(step.ref);
    if (
      !refs ||
      !binding ||
      !provider?.[op.action === "delete" ? "remove" : op.action]
    )
      throw httpError(409, "Download control unavailable");
    const decision = await options.preflight(sessionId, {
      permissionId: id,
      toolCallId: step.id,
      toolName: step.action,
      args: {
        ref: step.ref,
        ...(step.action === "download_delete" ? { deleteFiles: false } : {}),
      },
      oneShot: true,
    });
    if (decision !== "ask") throw httpError(403, "Permission denied");
    return { refs, op, binding };
  }
  async function preview(
    step: Input,
    sessionId: string,
    id: string,
    signal?: AbortSignal
  ): Promise<Step> {
    const { refs, op, binding } = await authorize(step, sessionId, id);
    const read = await readDownloadOperation(refs, op, signal);
    const target = read.preview.targets[0]!;
    return {
      ...step,
      dependsOn: step.dependsOn ?? [],
      selected: true,
      status: "pending",
      target: {
        ...target,
        name: redactToolOutput(target.name).slice(0, 256),
        instanceId: redactToolOutput(target.instanceId),
      },
      irreversible: op.action === "delete",
      impact:
        op.action === "pause"
          ? "Pause this transfer."
          : op.action === "resume"
            ? "Resume this transfer."
            : "Permanently remove this queue entry without requesting deletion of downloaded files.",
      fingerprint: read.fingerprint,
      expiresAt: binding.expiresAt,
    };
  }

  async function prepare(
    sessionId: string,
    callerId: string,
    args: unknown,
    owner?: WritePlanOwner | null,
    signal?: AbortSignal
  ) {
    options.checkNotQuiesced();
    if (owner === null) throw httpError(401, "Owner required");
    const input = submission.parse(args);
    const identity = owner && ownerHash(owner);
    const key = hashParameters({
      sessionId,
      callerId,
      identity,
      key: input.idempotencyKey,
    });
    const ordered = order(input.steps);
    const requestHash = hashParameters(ordered);
    function existing() {
      const found = [...records.values()].find((plan) => plan.key === key);
      if (found && found.requestHash !== requestHash)
        throw httpError(409, "Idempotency conflict");
      return found && current(found);
    }
    const previous = existing();
    if (previous) return previous;
    const targets = new Set<string>();
    for (const step of ordered) {
      const binding = references?.(sessionId).resolve(step.ref);
      if (!binding || redactToolOutput(step.id) !== step.id)
        throw httpError(400, "Invalid step");
      const identity = hashParameters([
        binding.instanceId,
        binding.engine,
        binding.nativeId,
      ]);
      if (targets.has(identity)) throw httpError(400, "Duplicate target");
      targets.add(identity);
    }
    const id = randomUUID();
    const steps = await Promise.all(
      ordered.map((step) => preview(step, sessionId, id, signal))
    );
    const expiresAt = Math.min(...steps.map((s) => s.expiresAt));
    if (signal?.aborted || expiresAt <= now().getTime())
      throw httpError(409, "Expired preview");
    const plan = {
      id,
      sessionId,
      callerId: redactToolOutput(owner?.name ?? callerId),
      ownerHash: identity,
      key,
      requestHash,
      createdAt: now().getTime(),
      expiresAt,
      steps,
      revision: 1,
    };
    return (
      existing() ??
      save({ ...plan, digest: hashParameters(plan), status: "pending" })
    );
  }
  function view(plan: Plan) {
    const {
      key: _key,
      ownerHash: _owner,
      requestHash: _request,
      steps,
      ...summary
    } = plan;
    return structuredClone({
      ...summary,
      steps: steps.map(
        ({ fingerprint: _fp, expiresAt: _expiry, ...step }) => step
      ),
    });
  }
  function current(plan: Plan) {
    if (plan.status !== "pending" || plan.expiresAt > now().getTime())
      return plan;
    return save(expire(structuredClone(plan)));
  }
  function lookup(id: string, owner: WritePlanOwner) {
    const plan = records.get(id);
    if (!plan || !visible(plan, owner))
      throw httpError(404, "Write plan not found");
    return structuredClone(current(plan));
  }
  function pending(id: string, digest: string, owner: WritePlanOwner) {
    const plan = lookup(id, owner);
    if (
      plan.status !== "pending" ||
      plan.digest !== digest ||
      plan.expiresAt <= now().getTime()
    )
      throw httpError(409, "Preview expired or already consumed");
    return plan;
  }
  async function execute(plan: Plan) {
    const verified = new Set<string>();
    for (const step of plan.steps) {
      if (!step.selected) continue;
      if (step.dependsOn.some((dep) => !verified.has(dep))) {
        step.status = "skipped";
        step.reason = "dependency";
        save(plan);
        continue;
      }
      step.status = "executing";
      save(plan);
      try {
        const { refs, op } = await authorize(step, plan.sessionId, plan.id);
        if (!provider || plan.expiresAt <= now().getTime())
          throw httpError(409, "Expired plan");
        const result = await dispatchDownloadOperation(
          provider,
          refs,
          op,
          step.fingerprint,
          { expired: () => plan.expiresAt <= now().getTime() }
        );
        const target = "targets" in result ? result.targets[0] : undefined;
        step.status = result.verified
          ? "verified"
          : target
            ? "unverified"
            : "unknown";
        step.receipt = {
          idempotencyKey: op.idempotencyKey!,
          verified: result.verified,
          at: now().getTime(),
          ...(target
            ? {
                phase: target.phase,
                badges: target.badges,
                present: target.phase !== undefined,
              }
            : {}),
        };
        if (result.verified) verified.add(step.id);
      } catch (error) {
        step.status =
          (error as { status?: number })?.status === 403 ? "denied" : "failed";
        step.reason = "preflight";
      }
      save(plan);
    }
    plan.status = outcome(plan);
    return view(save(plan));
  }
  const review = {
    list: (owner: WritePlanOwner) =>
      [...records.values()]
        .filter((plan) => visible(plan, owner))
        .reverse()
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(current)
        .map(view),
    read(id: string, owner: WritePlanOwner) {
      return view(lookup(id, owner));
    },
    async preview(id: string, body: unknown, owner: WritePlanOwner) {
      options.checkNotQuiesced();
      const parsed = selection.safeParse(body);
      if (!parsed.success) throw httpError(400, "Invalid selection");
      const plan = pending(id, parsed.data.digest, owner);
      const chosen = new Set(parsed.data.selected);
      if (
        chosen.size !== parsed.data.selected.length ||
        [...chosen].some((key) => !plan.steps.some((s) => s.id === key))
      )
        throw httpError(400, "Invalid step selection");
      for (const step of plan.steps) {
        const included = chosen.has(step.id);
        step.selected =
          included && step.dependsOn.every((dep) => chosen.has(dep));
        if (!step.selected) {
          chosen.delete(step.id);
          step.status = "skipped";
          step.reason = included ? "dependency" : "deselected";
        }
      }
      if (!chosen.size)
        throw httpError(
          400,
          "Select at least one step with all its prerequisites"
        );
      plan.status = "refreshing";
      save(plan);
      try {
        const steps = await Promise.all(
          plan.steps.map((step) =>
            step.selected
              ? preview(
                  {
                    id: step.id,
                    action: step.action,
                    ref: step.ref,
                    deleteFiles: step.deleteFiles,
                    dependsOn: step.dependsOn,
                  },
                  plan.sessionId,
                  id
                )
              : step
          )
        );
        if (plan.expiresAt <= now().getTime())
          throw httpError(409, "Expired preview");
        plan.steps = steps;
        plan.revision++;
        plan.status = "pending";
        plan.digest = hashParameters(plan);
        return view(save(plan));
      } catch {
        save(expire(plan));
        throw httpError(409, "Cannot refresh this preview. Submit a new plan.");
      }
    },
    async resolve(id: string, body: unknown, owner: WritePlanOwner) {
      options.checkNotQuiesced();
      const parsed = resolution.safeParse(body);
      if (!parsed.success) throw httpError(400, "Invalid plan decision");
      const plan = pending(id, parsed.data.digest, owner);
      plan.decidedBy = redactToolOutput(owner.name);
      plan.decidedAt = now().getTime();
      if (parsed.data.response === "deny") {
        plan.status = "denied";
        for (const step of plan.steps)
          if (step.selected) step.status = "denied";
      } else {
        plan.status = "executing";
      }
      // Persist the consumed grant before any asynchronous work can let a competing decision in.
      save(plan);
      const result =
        plan.status === "denied" ? view(plan) : await execute(plan);
      await auditDecision(plan);
      return result;
    },
  };
  function tool(
    sessionId: string,
    callerId: string,
    owner: () => WritePlanOwner | null | undefined
  ): CustomToolDefinition {
    return {
      name: "write_plan_submit",
      label: "Submit a write plan",
      description:
        "Submit up to 20 dependent download changes for one asynchronous owner approval. Use one download_list ref per task and step IDs in dependsOn. download_delete requires deleteFiles:false and excludes unfinished aria2 tasks. Reuse idempotencyKey for the same request. Pending is not completion. Never retry an unknown write.",
      parameters: z.toJSONSchema(submission, { io: "input" }),
      async execute(_callId, args, signal) {
        try {
          const plan = await prepare(
            sessionId,
            callerId,
            args,
            owner(),
            signal
          );
          return textResult({
            id: plan.id,
            status: plan.status,
            expiresAt: plan.expiresAt,
          });
        } catch {
          return {
            ...textResult({
              code: "plan_unavailable",
              message:
                "Check references, permissions, supported actions and dependencies.",
            }),
            isError: true,
          };
        }
      },
    };
  }
  return { review, tool };
}
export type WritePlanReview = ReturnType<typeof createWritePlans>["review"];
