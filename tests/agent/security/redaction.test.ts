import { expect, it } from "vitest";
import { summarizeArgs } from "../../../src/agent/security/redaction.ts";

it("redacts one-time sign-in codes without hiding application codes", () => {
  const summary = summarizeArgs({
    mfaCode: "123456",
    otp: "654321",
    code: "offline",
    status_code: 503,
  });
  expect(JSON.parse(summary)).toEqual({
    mfaCode: "***REDACTED***",
    otp: "***REDACTED***",
    code: "offline",
    status_code: 503,
  });
});
