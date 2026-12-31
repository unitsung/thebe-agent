export function extensionsSchemas() {
  return {
    Skill: {
      type: "object",
      required: ["name", "description", "scope", "enabled", "editable"],
      properties: {
        editable: { type: "boolean" },
        name: { type: "string" },
        description: { type: "string" },
        scope: { type: "string", enum: ["project", "global", "builtin"] },
        enabled: { type: "boolean" },
      },
    },
    SkillContent: {
      type: "object",
      required: ["name", "description", "content", "contentHash"],
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        content: { type: "string" },
        contentHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
    SkillList: {
      type: "object",
      required: ["skills"],
      properties: {
        skills: {
          type: "array",
          items: { $ref: "#/components/schemas/Skill" },
        },
      },
    },
    SkillPatch: {
      type: "object",
      required: ["enabled"],
      properties: { enabled: { type: "boolean" } },
    },
    SkillImport: {
      type: "object",
      required: ["content"],
      properties: {
        content: {
          type: "string",
          description: "Complete SKILL.md, at most 1 MB",
        },
      },
    },
    McpServerRegistration: {
      type: "object",
      required: ["name"],
      properties: {
        name: {
          type: "string",
          pattern: "^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$",
        },
        url: { type: "string" },
        command: { type: "string" },
        args: { type: "array", items: { type: "string" } },
        env: { type: "object", additionalProperties: { type: "string" } },
        headers: {
          type: "object",
          additionalProperties: { type: "string" },
        },
        description: { type: "string", maxLength: 300 },
        readTools: {
          type: "array",
          items: { type: "string" },
          description: "Tools the operator has verified to be read-only.",
        },
        exposure: {
          type: "string",
          enum: ["codemode", "deferred", "direct", "hidden"],
          description:
            "How the model reaches the tools. Default codemode; deferred makes them loadable by tool_search.",
        },
      },
      description:
        "Provide either url or command. Saved disabled; enable separately. Credentials are never returned.",
    },
    McpServer: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        configSource: { type: "string", enum: ["config", "env"] },
        removable: {
          type: "boolean",
          description: "Defined in the writable workspace .thebe/mcp.json.",
        },
        command: { type: "string" },
        url: { type: "string" },
        service: { type: "string" },
        category: { type: "string" },
        permission: { type: "string" },
        status: {
          type: "string",
          enum: ["disabled", "configured"],
          description:
            "Configured state only. Connections belong to the runtime's session.",
        },
        disabled: { type: "boolean" },
        disabledTools: {
          type: "array",
          items: { type: "string" },
          description: "Original tool names denied by the operator.",
        },
      },
    },
    McpServerPatch: {
      type: "object",
      oneOf: [
        {
          type: "object",
          required: ["enabled"],
          properties: { enabled: { type: "boolean" } },
          additionalProperties: false,
        },
        {
          type: "object",
          required: ["tool", "toolEnabled"],
          properties: {
            tool: {
              type: "string",
              minLength: 1,
              maxLength: 256,
              description: "Original MCP tool name.",
            },
            toolEnabled: {
              type: "boolean",
              description:
                "Restore or deny this tool without changing its approval policy.",
            },
          },
          additionalProperties: false,
        },
      ],
    },
    McpTool: {
      type: "object",
      description:
        "External MCP tool. Same shape as HomelabCapability with source=external.",
      required: ["id", "name", "source"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        source: { type: "string", enum: ["external"] },
        originalName: { type: "string" },
        serverName: { type: "string" },
        category: { type: "string" },
        permission: { type: "string" },
        inputSchema: { type: "object", additionalProperties: true },
      },
    },
    McpServerList: {
      type: "object",
      required: ["servers"],
      properties: {
        servers: {
          type: "array",
          items: { $ref: "#/components/schemas/McpServer" },
        },
      },
    },
    McpToolList: {
      type: "object",
      required: ["tools"],
      properties: {
        tools: {
          type: "array",
          items: { $ref: "#/components/schemas/McpTool" },
        },
      },
    },
    EnabledResource: {
      type: "object",
      required: ["identity", "version", "source", "kind"],
      properties: {
        identity: { type: "string" },
        version: { type: "string" },
        source: { type: "string" },
        kind: { type: "string", enum: ["skill", "extension", "prompt"] },
      },
    },
    EnabledResourceWrite: {
      type: "object",
      required: ["kind", "version", "source"],
      properties: {
        kind: { type: "string", enum: ["skill", "extension", "prompt"] },
        version: { type: "string" },
        source: { type: "string" },
      },
    },
    EnabledResourceList: {
      type: "object",
      required: ["resources"],
      properties: {
        resources: {
          type: "array",
          items: { $ref: "#/components/schemas/EnabledResource" },
        },
      },
    },
    AgentArtifact: {
      type: "object",
      required: [
        "artifactId",
        "kind",
        "title",
        "createdAt",
        "updatedAt",
        "contentType",
        "sizeBytes",
      ],
      properties: {
        artifactId: { type: "string" },
        kind: {
          type: "string",
          enum: [
            "diagnosis",
            "report",
            "resource_list",
            "operation_receipt",
            "task_output",
          ],
        },
        title: { type: "string" },
        sessionId: { type: "string" },
        runId: { type: "string" },
        resource: {
          type: "object",
          required: ["kind", "id"],
          properties: { kind: { type: "string" }, id: { type: "string" } },
        },
        createdAt: { type: "string" },
        updatedAt: { type: "string" },
        contentType: { type: "string" },
        sizeBytes: { type: "integer", minimum: 0 },
      },
    },
    ArtifactList: {
      type: "object",
      required: ["artifacts"],
      properties: {
        artifacts: {
          type: "array",
          items: { $ref: "#/components/schemas/AgentArtifact" },
        },
      },
    },
    ArtifactContent: {
      type: "object",
      required: ["artifact", "content"],
      properties: {
        artifact: { $ref: "#/components/schemas/AgentArtifact" },
        content: { type: "string" },
      },
    },
  };
}
