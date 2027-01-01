export function ticketsSchemas() {
  return {
    TicketList: {
      type: "object",
      required: ["tickets"],
      properties: {
        tickets: {
          type: "array",
          items: { $ref: "#/components/schemas/Ticket" },
        },
      },
    },
    Ticket: {
      type: "object",
      description:
        "One authorised unit of work. It wraps existing objects (a Goal keeps its own id and progress); its stage is derived from them, not stored.",
      required: [
        "id",
        "title",
        "mandate",
        "subscriptions",
        "inputs",
        "origins",
        "channels",
        "links",
        "createdAt",
      ],
      properties: {
        id: {
          type: "string",
          description:
            "Derived from the decision that produced it, so the same request gives the same id.",
        },
        title: { type: "string" },
        mandate: {
          type: "object",
          required: ["strength", "decidedBy", "evalId", "requester"],
          properties: {
            strength: { type: "string", enum: ["explicit", "inferred"] },
            decidedBy: { type: "string", enum: ["direct", "eval"] },
            evalId: { type: "string" },
            requester: { type: "string" },
            policyVersion: {
              type: "string",
              description: "Eval only: the policy it was taken on under.",
            },
            matchedRuleIds: { type: "array", items: { type: "string" } },
            scope: {
              type: "array",
              items: { type: "string" },
              description:
                "Eval only: what the Ticket may touch, as service:write (container:write): writes on that service that are not irreversible. Inferred from what the event is about, never from what the model said. Empty authorises nothing to be done without the person.",
            },
          },
        },
        subscriptions: { type: "array", items: { type: "string" } },
        inputs: {
          type: "array",
          items: { $ref: "#/components/schemas/TicketInput" },
          description:
            "Later events on subscribed threads attached to the ticket without a new assessment. Fresh inputs reach the worker's next checkpoint as untrusted data.",
        },
        origins: {
          type: "array",
          items: { $ref: "#/components/schemas/TicketOrigin" },
          description:
            "Actor and human classification for the events that produced this Ticket.",
        },
        channels: {
          type: "array",
          items: { $ref: "#/components/schemas/ChannelRef" },
          description:
            "Write destinations recorded from Source events attached to this Ticket.",
        },
        assignments: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "state", "createdAt"],
            properties: {
              id: { type: "string" },
              state: {
                type: "string",
                enum: ["pending", "running", "ended"],
              },
              createdAt: { type: "string", format: "date-time" },
              startedAt: { type: "string", format: "date-time" },
              endedAt: { type: "string", format: "date-time" },
              endedReason: { type: "string" },
              report: {
                type: "object",
                required: ["state", "summary", "at"],
                properties: {
                  state: { type: "string" },
                  summary: { type: "string" },
                  at: { type: "string", format: "date-time" },
                  evidence: { type: "string" },
                  artifactId: { type: "string" },
                },
              },
            },
          },
        },
        links: {
          type: "object",
          required: ["sessionIds"],
          properties: {
            legacyGoalId: { type: "string" },
            sourceSessionId: {
              type: "string",
              description: "App conversation that delegated the Ticket.",
            },
            sessionIds: { type: "array", items: { type: "string" } },
            decisionId: {
              type: "string",
              description: "The Decision that took the work on.",
            },
          },
        },
        createdAt: { type: "string", format: "date-time" },
      },
    },
    TicketDelegateRequest: {
      type: "object",
      required: ["task", "idempotencyKey"],
      properties: {
        task: {
          type: "string",
          maxLength: 16000,
          description:
            "The complete long-running objective. The worker does not inherit the caller's conversation.",
        },
        idempotencyKey: {
          type: "string",
          minLength: 1,
          maxLength: 256,
          description:
            "Stable caller-generated key. Retrying with the same key returns the existing Ticket.",
        },
        criteria: {
          type: "array",
          maxItems: 20,
          items: { type: "string", minLength: 1, maxLength: 500 },
        },
        maxIterations: {
          type: "integer",
          minimum: 1,
          description:
            "Optional positive checkpoint budget; defaults to 8. There is no fixed upper bound.",
        },
        observe: {
          type: "boolean",
          description: "Inspect and report without changing anything.",
        },
        allowAsk: {
          type: "boolean",
          default: true,
          description:
            "Let the worker pause with a question answerable through /v1/tickets/{id}/reply.",
        },
        reviewBeforeDone: {
          type: "boolean",
          description:
            "After independent review passes, wait for the person to accept the result.",
        },
        threads: {
          type: "array",
          description:
            "Thread keys this Ticket concerns, e.g. resource:container:emby or {kind, id}. While it is open, later triggers on these threads attach as inputs without a new assessment.",
          items: {
            oneOf: [
              { type: "string", minLength: 1 },
              {
                type: "object",
                required: ["kind", "id"],
                additionalProperties: false,
                properties: {
                  kind: { type: "string", minLength: 1 },
                  id: { type: "string", minLength: 1 },
                },
              },
            ],
          },
        },
      },
      additionalProperties: false,
    },
    TicketReplyRequest: {
      type: "object",
      properties: {
        attentionId: {
          type: "string",
          description: "The open Attention id from the Ticket or its Goal.",
        },
        answer: {
          type: "string",
          maxLength: 4000,
          description:
            "The answer, or feedback when sending a reviewed result back.",
        },
        decision: {
          type: "string",
          enum: ["accept", "reject"],
          description: "Required when the Attention is a review.",
        },
        permissionId: {
          type: "string",
          description:
            "A pending permission id from TicketTask.pendingPermissions.",
        },
        permissionDecision: {
          type: "string",
          enum: ["allow", "deny"],
          description: "The decision for permissionId.",
        },
        placementId: {
          type: "string",
          description:
            "The pending operation id from receipt.placementAttention.",
        },
        placementDecision: {
          type: "string",
          enum: ["allow", "deny"],
          description: "The operator decision for placementId.",
        },
      },
      additionalProperties: false,
    },
    TicketPlacement: {
      type: "object",
      required: ["id", "source", "destination", "state"],
      properties: {
        id: { type: "string" },
        source: { type: "string" },
        destination: { type: "string" },
        state: {
          type: "string",
          enum: ["pending", "denied", "dispatching", "verified", "uncertain"],
        },
        decidedAt: { type: "string", format: "date-time" },
        dispatchedAt: { type: "string", format: "date-time" },
        verifiedAt: { type: "string", format: "date-time" },
        stoppedAt: { type: "string", format: "date-time" },
        verification: { type: "string", enum: ["sha256"] },
        skill: {
          type: "object",
          required: ["name", "digest"],
          properties: {
            name: { type: "string" },
            digest: { type: "string" },
          },
        },
      },
    },
    TicketNoteRequest: {
      type: "object",
      required: ["note"],
      properties: {
        note: {
          type: "string",
          minLength: 1,
          maxLength: 4000,
          description:
            "Guidance for the next worker checkpoint. It does not interrupt the active checkpoint.",
        },
      },
      additionalProperties: false,
    },
    TicketExecutionList: {
      type: "object",
      required: ["tickets"],
      properties: {
        tickets: {
          type: "array",
          items: { $ref: "#/components/schemas/TicketTask" },
        },
      },
    },
    TicketEventPage: {
      type: "object",
      required: ["events", "next"],
      properties: {
        events: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "ticketId", "type", "at"],
            properties: {
              id: { type: "string" },
              ticketId: { type: "string" },
              type: { type: "string" },
              at: { type: "string", format: "date-time" },
            },
            additionalProperties: true,
          },
        },
        next: { type: "integer", minimum: 0 },
      },
    },
    TicketTask: {
      type: "object",
      required: ["ticket", "stage", "pendingPermissions", "receipt"],
      properties: {
        ticket: { $ref: "#/components/schemas/Ticket" },
        stage: {
          type: "string",
          enum: [
            "unassigned",
            "running",
            "attention",
            "paused",
            "completed",
            "blocked",
            "failed",
            "cancelled",
          ],
        },
        goal: { $ref: "#/components/schemas/ProductGoal" },
        pendingPermissions: {
          type: "array",
          items: { $ref: "#/components/schemas/PendingPermission" },
        },
        execution: {
          type: "object",
          required: [
            "status",
            "phase",
            "iteration",
            "maxIterations",
            "updatedAt",
            "controls",
          ],
          properties: {
            status: { type: "string" },
            phase: { type: "string" },
            progress: { type: "number" },
            currentStep: { type: "string" },
            iteration: { type: "integer" },
            maxIterations: { type: "integer" },
            updatedAt: { type: "string", format: "date-time" },
            watchdog: { $ref: "#/components/schemas/GoalWatchdog" },
            controls: {
              type: "object",
              required: ["pause", "resume", "stop", "retry", "reply"],
              properties: {
                pause: { type: "boolean" },
                resume: { type: "boolean" },
                stop: { type: "boolean" },
                retry: { type: "boolean" },
                reply: { type: "boolean" },
              },
            },
          },
        },
        receipt: {
          type: "object",
          required: ["state", "complete"],
          properties: {
            state: {
              type: "string",
              enum: [
                "unassigned",
                "running",
                "attention",
                "paused",
                "completed",
                "blocked",
                "failed",
                "cancelled",
              ],
            },
            complete: { type: "boolean" },
            placementAttention: {
              $ref: "#/components/schemas/TicketPlacement",
            },
            placementReport: {
              $ref: "#/components/schemas/TicketPlacement",
            },
            summary: { type: "string" },
            report: {
              $ref: "#/components/schemas/ProductGoal/properties/report",
            },
            attention: {
              type: "object",
              required: ["id", "kind", "question", "askedAt"],
              properties: {
                id: { type: "string" },
                kind: { type: "string", enum: ["answer", "review"] },
                question: { type: "string" },
                options: { type: "array", items: { type: "string" } },
                askedAt: { type: "string", format: "date-time" },
              },
            },
            finalReport: { type: "string" },
            artifactId: { type: "string" },
            error: { type: "string" },
          },
        },
      },
    },
    TicketDelegation: {
      allOf: [
        { $ref: "#/components/schemas/TicketTask" },
        {
          type: "object",
          required: ["reused"],
          properties: {
            reused: {
              type: "boolean",
              description:
                "True when this key already named a Ticket and no task was started.",
            },
          },
        },
      ],
    },
    DecisionAttachment: {
      allOf: [
        { $ref: "#/components/schemas/TicketTask" },
        {
          type: "object",
          required: ["decisionId", "attachedTicketId", "reused"],
          properties: {
            decisionId: { type: "string" },
            attachedTicketId: { type: "string" },
            reused: { type: "boolean" },
          },
        },
      ],
    },
    TicketInput: {
      type: "object",
      description:
        "One later event on a subscribed thread attached to the ticket without a new assessment.",
      required: [
        "triggerId",
        "seq",
        "source",
        "kind",
        "thread",
        "at",
        "attachedAt",
      ],
      properties: {
        triggerId: { type: "string" },
        seq: { type: "integer" },
        source: { type: "string" },
        kind: { type: "string" },
        thread: { type: "string" },
        at: { type: "string", format: "date-time" },
        attachedAt: { type: "string", format: "date-time" },
        actor: { $ref: "#/components/schemas/ActorRef" },
        human: {
          type: "boolean",
          description:
            "Whether the Source classifies the event as human-originated.",
        },
        channel: { $ref: "#/components/schemas/ChannelRef" },
        note: {
          type: "string",
          description:
            "Optional routing context supplied when a person explicitly attached this event.",
        },
        payload: { type: "object" },
      },
    },
    ActorRef: {
      type: "object",
      required: ["source", "id"],
      properties: {
        source: { type: "string" },
        id: { type: "string" },
      },
    },
    ChannelRef: {
      type: "object",
      required: ["source", "thread"],
      properties: {
        source: { type: "string" },
        thread: { type: "string" },
        address: {
          type: "object",
          additionalProperties: { type: "string" },
        },
      },
    },
    TicketOrigin: {
      type: "object",
      required: ["triggerId", "source"],
      properties: {
        triggerId: { type: "string" },
        source: { type: "string" },
        actor: { $ref: "#/components/schemas/ActorRef" },
        human: { type: "boolean" },
        channel: { $ref: "#/components/schemas/ChannelRef" },
      },
    },

    ProductGoal: {
      type: "object",
      description:
        "Product-facing Goal. id and sessionId are the parent thebeSessionId.",
      properties: {
        id: { type: "string" },
        sessionId: { type: "string" },
        title: { type: "string" },
        status: {
          type: "string",
          enum: [
            "queued",
            "running",
            "paused",
            "succeeded",
            "failed",
            "cancelled",
          ],
        },
        phase: { type: "string" },
        progress: { type: "number" },
        currentStep: { type: "string" },
        iteration: { type: "integer" },
        maxIterations: { type: "integer" },
        criteria: { type: "array", items: { type: "string" } },
        createdAt: { type: "string" },
        updatedAt: { type: "string" },
        finishedAt: { type: "string" },
        summary: { type: "string" },
        finalReport: {
          type: "string",
          description:
            "The isolated worker/reviewer result retained with a terminal Goal.",
        },
        artifactId: { type: "string" },
        currentRun: { $ref: "#/components/schemas/ProductGoalRun" },
        error: {
          type: "object",
          properties: {
            code: { type: "string" },
            message: { type: "string" },
            retryable: { type: "boolean" },
          },
        },
        controls: {
          type: "object",
          properties: {
            pause: { type: "boolean" },
            resume: {
              type: "boolean",
              description:
                "False while the Goal waits on an `attention`: answer it instead of resuming.",
            },
            stop: { type: "boolean" },
          },
        },
        attention: {
          type: "object",
          description:
            "The one open request for the person, present while the Goal is paused waiting: a question to answer (kind answer) or a finished result to accept (kind review). Answer it with POST /v1/tickets/{id}/reply.",
          required: ["id", "kind", "question", "askedAt"],
          properties: {
            id: { type: "string" },
            kind: { type: "string", enum: ["answer", "review"] },
            question: { type: "string" },
            options: { type: "array", items: { type: "string" } },
            askedAt: { type: "string" },
          },
        },
        ticketId: {
          type: "string",
          description:
            "The Ticket that authorises this task, when one was recorded.",
        },
        report: {
          type: "object",
          description:
            "What the worker last reported through the goal_report tool.",
          required: ["state", "at"],
          properties: {
            state: {
              type: "string",
              enum: [
                "progress",
                "ready",
                "blocked",
                "waiting",
                "ask",
                "dropped",
              ],
            },
            summary: { type: "string" },
            evidence: { type: "string" },
            blocker: { type: "string" },
            question: { type: "string" },
            options: { type: "array", items: { type: "string" } },
            reason: { type: "string" },
            at: { type: "string" },
          },
        },
        watchdog: {
          $ref: "#/components/schemas/GoalWatchdog",
        },
      },
    },
    GoalWatchdog: {
      type: "object",
      description:
        "The Watchdog's latest bounded intervention. `waiting_for_person` is a paused Goal in Activity's person/stalled stage.",
      required: ["state", "reason", "action", "since", "at"],
      properties: {
        state: {
          type: "string",
          enum: ["checking", "retrying", "waiting_for_person"],
        },
        reason: {
          type: "string",
          enum: [
            "goal_no_progress",
            "worker_inactivity",
            "reviewer_inactivity",
          ],
        },
        action: {
          type: "string",
          enum: ["status_check", "retry_worker", "pause"],
        },
        since: { type: "string", format: "date-time" },
        at: { type: "string", format: "date-time" },
        summary: { type: "string" },
      },
    },
  };
}
