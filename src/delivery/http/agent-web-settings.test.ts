import { describe, expect, it } from "vitest";
import {
  AgentResponseError,
  settingsSectionState,
} from "../../../web/lib/agent-client.js";
import {
  REDACTED,
  applyConfigEdits,
  buildTargetFromForm,
  describeTestResult,
  emptyTargetForm,
  formFromTarget,
  parseDailyTokens,
  parseQuietHoursInput,
  redactedEqual,
  safeHttpUrl,
} from "../../../web/settings/model.js";

describe("settingsSectionState", () => {
  it("maps errors to section states", () => {
    expect(settingsSectionState(null)).toBe("ready");
    expect(
      settingsSectionState(
        new AgentResponseError(503, { code: "im_unavailable" })
      )
    ).toBe("unavailable");
    expect(
      settingsSectionState(
        new AgentResponseError(503, {
          serverMessage: "notifications unavailable",
        })
      )
    ).toBe("unavailable");
    expect(
      settingsSectionState(new AgentResponseError(503, { code: "quiesced" }))
    ).toBe("error");
    expect(settingsSectionState(new AgentResponseError(401))).toBe("forbidden");
    expect(settingsSectionState(new AgentResponseError(403))).toBe("forbidden");
    expect(settingsSectionState(new AgentResponseError(500))).toBe("error");
    expect(settingsSectionState(new TypeError("fetch failed"))).toBe("error");
  });
});

describe("parseQuietHoursInput", () => {
  it("treats empty input as off and validates windows", () => {
    expect(parseQuietHoursInput({ start: "", end: "" })).toEqual({
      ok: true,
      value: null,
    });
    expect(
      parseQuietHoursInput({
        start: "23:00",
        end: "07:00",
        timeZone: " Asia/Shanghai ",
      })
    ).toEqual({
      ok: true,
      value: { start: "23:00", end: "07:00", timeZone: "Asia/Shanghai" },
    });
    expect(parseQuietHoursInput({ start: "23:00", end: "07:00" })).toEqual({
      ok: true,
      value: { start: "23:00", end: "07:00" },
    });
    expect(parseQuietHoursInput({ start: "24:00", end: "07:00" }).ok).toBe(
      false
    );
    expect(parseQuietHoursInput({ start: "23:00", end: "" }).ok).toBe(false);
    expect(parseQuietHoursInput({ start: "08:00", end: "08:00" }).ok).toBe(
      false
    );
    expect(
      parseQuietHoursInput({
        start: "08:00",
        end: "09:00",
        timeZone: "Nope/Zone",
      }).ok
    ).toBe(false);
  });
});

describe("redactedEqual", () => {
  it("matches only identical strings", () => {
    expect(redactedEqual(REDACTED, REDACTED)).toBe(true);
    expect(redactedEqual("a", "b")).toBe(false);
    expect(redactedEqual(undefined, undefined)).toBe(false);
  });
});

describe("buildTargetFromForm", () => {
  const channel = {
    id: "webhook",
    addressFields: [
      { key: "url", label: "URL", required: true },
      { key: "token", label: "Token", secret: true },
    ],
  };

  it("builds a new target and generates a unique id", () => {
    const form = {
      ...emptyTargetForm("webhook"),
      thread: "ops",
      address: { url: "https://x.test/hook", token: "" },
      allCategories: false,
      categories: ["failed", "budget"],
      minPriority: "critical",
      quiet: { start: "22:00", end: "06:00", timeZone: "" },
    };
    const built = buildTargetFromForm(form, channel, { takenIds: ["webhook"] });
    expect(built).toEqual({
      ok: true,
      target: {
        id: "webhook-2",
        channel: {
          source: "webhook",
          thread: "ops",
          address: { url: "https://x.test/hook" },
        },
        categories: ["failed", "budget"],
        minPriority: "critical",
        quietHours: { start: "22:00", end: "06:00" },
        enabled: true,
      },
    });
  });

  it("requires thread, required address fields and categories", () => {
    const base = {
      ...emptyTargetForm("webhook"),
      thread: "t",
      address: { url: "u" },
    };
    expect(buildTargetFromForm({ ...base, thread: " " }, channel).ok).toBe(
      false
    );
    expect(buildTargetFromForm({ ...base, address: {} }, channel).ok).toBe(
      false
    );
    expect(
      buildTargetFromForm(
        { ...base, allCategories: false, categories: [] },
        channel
      ).ok
    ).toBe(false);
    expect(
      buildTargetFromForm(
        { ...base, quiet: { start: "bad", end: "07:00", timeZone: "" } },
        channel
      ).ok
    ).toBe(false);
  });

  it("keeps unknown fields and redacted secrets when editing", () => {
    const existing = {
      id: "t1",
      label: "Old",
      channel: {
        source: "webhook",
        thread: "ops",
        address: { url: "https://x.test", token: REDACTED },
      },
      categories: "all",
      minPriority: "normal",
      digest: { windowMinutes: 30, categories: ["completed"] },
      enabled: false,
    };
    const form = { ...formFromTarget(existing), label: "", minPriority: "low" };
    const built = buildTargetFromForm(form, channel, { existing });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.target.digest).toEqual(existing.digest);
    expect(built.target.channel.address).toEqual({
      url: "https://x.test",
      token: REDACTED,
    });
    expect(built.target).not.toHaveProperty("label");
    expect(built.target).not.toHaveProperty("minPriority");
    expect(built.target.id).toBe("t1");
    expect(built.target.enabled).toBe(false);
  });
});

describe("applyConfigEdits", () => {
  it("keeps redacted values and applies only edited fields", () => {
    const config = { telegram: { botToken: REDACTED }, smtp: { host: "h" } };
    expect(
      applyConfigEdits(config, { "smtp.host": "mail", "smtp.port": "25" })
    ).toEqual({
      telegram: { botToken: REDACTED },
      smtp: { host: "mail", port: "25" },
    });
    expect(config.smtp).toEqual({ host: "h" });
  });
});

describe("misc helpers", () => {
  it("describes test results honestly", () => {
    expect(describeTestResult({ status: "sent" })).toContain("服务方已接受");
    expect(describeTestResult({ status: "retry", reason: "429" })).toContain(
      "429"
    );
  });

  it("parses the daily budget", () => {
    expect(parseDailyTokens("0")).toEqual({ ok: true, value: 0, pauses: true });
    expect(parseDailyTokens(" 1000 ")).toEqual({
      ok: true,
      value: 1000,
      pauses: false,
    });
    expect(parseDailyTokens("-1").ok).toBe(false);
    expect(parseDailyTokens("1.5").ok).toBe(false);
    expect(parseDailyTokens("").ok).toBe(false);
  });

  it("only links http(s) login content", () => {
    expect(safeHttpUrl("https://a.test/qr")).toBe("https://a.test/qr");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("weixin-qr-payload")).toBeNull();
  });
});
