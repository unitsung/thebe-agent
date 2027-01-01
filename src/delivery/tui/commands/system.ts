import { spawn } from "node:child_process";
import { join } from "node:path";
import type { SelectItem, TuiMode } from "../rendering/adapter.ts";
import { PERMISSION_MODES } from "../../../agent/runtime/interface.ts";
import {
  parseTuiPermissionMode,
  permissionModeLabel,
} from "../settings/permission-mode.ts";
import type {
  PermissionMode,
  ThebeAgent,
  ThinkingLevel,
} from "../../../agent/index.ts";

const PERMISSION_MODE_SUMMARY: Record<PermissionMode, string> = {
  plan: "read-only; shell and write tools are denied",
  manual: "ask for every action that needs approval",
  auto: "the model reviews each action and asks when unsure",
  acceptEdits:
    "edits inside the workspace and sandboxed commands run without asking",
  bypassPermissions:
    "skip ordinary approvals in this session, keeping command guards and sandbox",
};
import type { ThemeName } from "../theme.ts";
import {
  ensureThebeConfigFile,
  getExternalEditorCommand,
  getThebeAgentDir,
  getThebeConfigPath,
  loadThebeConfig,
  saveThebeConfig,
} from "../settings/config.ts";
import { attachSelectList, attachSettingsMenu } from "../overlays/index.ts";
import type { SlashHost } from "./context.ts";

async function confirmBypass(host: SlashHost): Promise<boolean> {
  const selected = await attachSelectList(
    host.tui,
    [
      { label: "Cancel", value: "cancel" },
      {
        label: "Turn on bypassPermissions (current session only)",
        value: "bypass",
      },
    ],
    host.editor,
    undefined,
    host.getActiveSelectListTheme()
  );
  return selected?.value === "bypass";
}

async function confirmSandboxOff(host: SlashHost): Promise<boolean> {
  const selected = await attachSelectList(
    host.tui,
    [
      { label: "Cancel", value: "cancel" },
      {
        label: "Turn the OS sandbox off (command guard stays on)",
        value: "off",
      },
    ],
    host.editor,
    undefined,
    host.getActiveSelectListTheme()
  );
  return selected?.value === "off";
}

export async function handleSystemCommand(
  host: SlashHost,
  agent: ThebeAgent,
  name: string,
  arg: string
): Promise<boolean> {
  const persistSetting = async (
    patch: Parameters<typeof saveThebeConfig>[0]
  ): Promise<boolean> => {
    try {
      await saveThebeConfig(patch);
      return true;
    } catch (error) {
      host.notice(
        `setting was not saved: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return false;
    }
  };
  const applyMode = async (mode: PermissionMode) => {
    if (mode === "bypassPermissions") {
      await agent.setSessionPermissionMode(await host.ensureSession(), mode);
    } else if (
      host.sessionId &&
      !(await agent.sessionPermissionMode(host.sessionId)).inherited
    ) {
      await agent.setSessionPermissionMode(host.sessionId, mode);
    } else {
      await agent.updatePermissionMode(mode);
    }
  };
  const activeMode = async () =>
    host.sessionId
      ? (await agent.sessionPermissionMode(host.sessionId)).mode
      : agent.permissionMode();
  switch (name) {
    case "permissions": {
      const applyPermissionMode = async (
        mode: PermissionMode
      ): Promise<void> => {
        if (
          mode === "bypassPermissions" &&
          (await activeMode()) !== "bypassPermissions" &&
          !(await confirmBypass(host))
        ) {
          host.notice("bypassPermissions left off");
          return;
        }
        try {
          await applyMode(mode);
          host.notice(
            `permission mode: ${permissionModeLabel(mode)} — ${PERMISSION_MODE_SUMMARY[mode]}`
          );
        } catch (error) {
          host.notice(
            `permission mode was not saved: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      };
      if (arg) {
        const chosen = parseTuiPermissionMode(arg);
        if (!chosen) {
          host.notice(
            "usage: /permissions plan|manual|auto|acceptEdits|fullaccess"
          );
        } else {
          await applyPermissionMode(chosen);
        }
        break;
      }
      const current = await activeMode();
      const selected = await attachSelectList(
        host.tui,
        PERMISSION_MODES.map((mode) => ({
          label: `${current === mode ? "★ " : "  "}${permissionModeLabel(mode)} — ${PERMISSION_MODE_SUMMARY[mode]}`,
          value: mode,
        })),
        host.editor,
        undefined,
        host.getActiveSelectListTheme()
      );
      if (selected) {
        await applyPermissionMode(
          parseTuiPermissionMode(selected.value) ?? "manual"
        );
      }
      break;
    }
    case "config": {
      const configPath = getThebeConfigPath();
      if (arg === "path") {
        const config = await loadThebeConfig();
        const workspacePath =
          config.workspacePath?.trim() ||
          process.env.THEBE_WORKSPACE_DIR?.trim();
        const outputDirectory =
          config.outputDirectory?.trim() ||
          process.env.THEBE_OUTPUT_DIR?.trim() ||
          (workspacePath
            ? join(workspacePath, ".thebe", "outputs")
            : undefined);
        host.notice(
          `Thebe config: ${configPath}\nPi agent files: ${getThebeAgentDir()}\nWorkspace: ${workspacePath ?? "(not configured)"}\nDocument output: ${outputDirectory ?? "(not configured)"}`
        );
        break;
      }
      if (arg && arg !== "edit") {
        host.notice("usage: /config or /config path");
        break;
      }

      await ensureThebeConfigFile();
      const editorCommand = getExternalEditorCommand(await loadThebeConfig());
      const [editor, ...editorArgs] = editorCommand.split(" ").filter(Boolean);
      if (!editor) {
        host.notice(`No editor configured. Edit ${configPath}`);
        break;
      }

      host.tui.stop();
      try {
        process.stdout.write(
          `Opening Thebe config with ${editorCommand}\nThebe will resume when the editor exits.\n`
        );
        const exitCode = await new Promise<number | null>((resolve) => {
          const child = spawn(editor, [...editorArgs, configPath], {
            stdio: "inherit",
            shell: process.platform === "win32",
          });
          child.on("error", () => resolve(null));
          child.on("close", (code) => resolve(code));
        });
        if (exitCode !== 0) {
          host.notice(
            `Could not open config with ${editorCommand}. File: ${configPath}`
          );
        }
      } finally {
        host.tui.start();
        host.tui.setFocus(host.editor);
        host.tui.requestRender(true);
      }
      break;
    }
    case "tui": {
      const applyMode = async (chosen: TuiMode): Promise<void> => {
        if (!(await persistSetting({ tuiMode: chosen }))) return;
        if (host.tui.mode === chosen) {
          host.notice(`TUI mode already "${chosen}"`);
          return;
        }
        if (host.options.onTuiModeChange) {
          host.notice(`switching TUI mode to "${chosen}"`);
          await host.options.onTuiModeChange(chosen);
          return;
        }
        host.notice(
          `TUI mode set to "${chosen}" (saved; host did not apply a live switch)`
        );
      };
      if (arg) {
        if (arg === "fullscreen" || arg === "regular") {
          await applyMode(arg);
        } else {
          host.notice("usage: /tui regular|fullscreen");
        }
        break;
      }
      const currentTuiMode = host.tui.mode;
      const items: SelectItem[] = [
        {
          label: `${currentTuiMode === "regular" ? "★ " : "  "}Inline Text (regular scrolling terminal text)`,
          value: "regular",
        },
        {
          label: `${currentTuiMode === "fullscreen" ? "★ " : "  "}Fullscreen (alternate screen viewport with mouse scrolling)`,
          value: "fullscreen",
        },
      ];
      const selected = await attachSelectList(
        host.tui,
        items,
        host.editor,
        undefined,
        host.getActiveSelectListTheme()
      );
      if (selected) {
        await applyMode(selected.value as TuiMode);
      }
      break;
    }
    case "settings": {
      const cfg = await loadThebeConfig();
      const agentSettings = agent.getAgentSettings();
      await attachSettingsMenu(host.tui, host.editor, {
        theme: host.currentTheme,
        thinking: host.currentThinking,
        tuiMode: host.tui.mode,
        permissionMode: await activeMode(),
        sandboxEnabled: agentSettings.sandboxEnabled,
        autoCompact: agentSettings.autoCompact,
        autoSummary: agent.autoSummaryEnabled(),
        autoSummaryDelayMs: agent.autoSummaryDelayMs(),
        hideThinking: cfg.hideThinking ?? true,
        onSettingChange: async (id, value) => {
          if (id === "theme") {
            try {
              await host.applyTheme(value as ThemeName);
            } catch (error) {
              host.notice(
                `theme applied, but it was not saved: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            }
          } else if (id === "thinking") {
            if (agent) {
              await host.setThinkingLevel(value as ThinkingLevel);
              host.updateFooter();
              host.updateEditorBorderColor();
            }
            if (!(await persistSetting({ defaultThinkingLevel: value })))
              return;
          } else if (id === "tui") {
            if (!(await persistSetting({ tuiMode: value as TuiMode }))) return;
            if (host.tui.mode !== value && host.options.onTuiModeChange) {
              await host.options.onTuiModeChange(value as TuiMode);
            }
          } else if (id === "permissionMode") {
            const mode = parseTuiPermissionMode(value) ?? "manual";
            if (
              mode === "bypassPermissions" &&
              (await activeMode()) !== "bypassPermissions" &&
              !(await confirmBypass(host))
            ) {
              host.notice("bypassPermissions left off");
            } else {
              try {
                await applyMode(mode);
                host.notice(
                  `permission mode: ${permissionModeLabel(mode)} — ${PERMISSION_MODE_SUMMARY[mode]}`
                );
              } catch (error) {
                host.notice(
                  `permission mode was not saved: ${
                    error instanceof Error ? error.message : String(error)
                  }`
                );
              }
            }
          } else if (id === "sandboxEnabled") {
            const enabled = value === "true";
            const current = agent.getAgentSettings().sandboxEnabled;
            if (!enabled && current && !(await confirmSandboxOff(host))) {
              host.notice("sandbox left on");
              return;
            }
            try {
              const next = await agent.updateAgentSettings({
                sandboxEnabled: enabled,
              });
              host.notice(
                next.sandboxEnabled
                  ? "OS sandbox on"
                  : "OS sandbox off; the command guard stays on"
              );
            } catch (error) {
              host.notice(
                error instanceof Error
                  ? error.message
                  : "sandbox setting was not changed"
              );
            }
          } else if (id === "autoCompact") {
            const enabled = value === "true";
            try {
              await agent.updateAgentSettings({ autoCompact: enabled });
            } catch (error) {
              host.notice(
                `auto-compact was not saved: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
              return;
            }
            if (agent && host.sessionId) {
              try {
                await agent.setAutoCompactionEnabled(host.sessionId, enabled);
              } catch (error) {
                host.notice(
                  `auto-compact was saved, but this session did not accept it: ${
                    error instanceof Error ? error.message : String(error)
                  }`
                );
                return;
              }
            }
            host.notice(
              enabled
                ? "auto-compact enabled (official Pi threshold/overflow)"
                : "auto-compact disabled"
            );
          } else if (id === "autoSummary") {
            const enabled = value === "true";
            try {
              await agent.updateAgentSettings({ autoSummary: enabled });
            } catch (error) {
              host.notice(
                `auto-summary was not saved: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
              return;
            }
            host.notice(
              enabled ? "auto-summary enabled" : "auto-summary disabled"
            );
          } else if (id === "autoSummaryDelay") {
            const seconds = Number(value.replace(/s$/, ""));
            const delayMs = seconds * 1000;
            try {
              await agent.updateAgentSettings({ autoSummaryDelayMs: delayMs });
            } catch (error) {
              host.notice(
                `auto-summary delay was not saved: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
              return;
            }
            host.notice(`auto-summary delay set to ${seconds}s`);
          } else if (id === "hideThinking") {
            host.setHideThinking(value === "true");
          }
        },
      });
      break;
    }
    case "theme": {
      if (arg) {
        if (arg === "dark" || arg === "light") {
          try {
            await host.applyTheme(arg);
            host.notice(`theme set to ${arg}`);
          } catch (error) {
            host.notice(
              `theme applied, but it was not saved: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
        } else {
          host.notice("usage: /theme dark|light");
        }
        break;
      }
      const previous = host.currentTheme;
      const items: SelectItem[] = [
        {
          label: `${host.currentTheme === "dark" ? "★ " : "  "}Dark theme`,
          value: "dark",
        },
        {
          label: `${host.currentTheme === "light" ? "★ " : "  "}Light theme`,
          value: "light",
        },
      ];
      const selected = await attachSelectList(
        host.tui,
        items,
        host.editor,
        (item) => {
          void host.applyTheme(item.value as ThemeName, false);
        },
        host.getActiveSelectListTheme()
      );
      if (selected) {
        const chosen = selected.value as ThemeName;
        try {
          await host.applyTheme(chosen);
          host.notice(`theme set to ${chosen}`);
        } catch (error) {
          host.notice(
            `theme applied, but it was not saved: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      } else {
        await host.applyTheme(previous, false);
      }
      break;
    }
    default:
      return false;
  }
  return true;
}
