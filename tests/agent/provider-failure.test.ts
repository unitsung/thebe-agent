import { describe, expect, it } from "vitest";
import { describeProviderFailure } from "../../src/agent/provider-failure.ts";

describe("describeProviderFailure", () => {
  it("reads an expired key as an upstream auth failure with the provider's own wording", () => {
    const failure = describeProviderFailure(
      '401 {"type":"error","error":{"type":"authentication_error","code":"api_key_expired","message":"This API key has expired."}}'
    );
    expect(failure).toEqual({
      status: 502,
      code: "provider_auth_failed",
      message:
        "The model provider rejected Core's credentials (401): This API key has expired.",
    });
  });

  it("separates rate limits and other upstream faults", () => {
    expect(describeProviderFailure("429 Too Many Requests")).toMatchObject({
      status: 429,
      code: "provider_rate_limited",
    });
    expect(describeProviderFailure("503")).toMatchObject({
      status: 502,
      code: "provider_error",
      message: "The model provider failed (503): HTTP 503",
    });
  });

  it("reads the colon form some providers use", () => {
    expect(
      describeProviderFailure(
        '503: {"message":"No available accounts: no available accounts","type":"api_error"}'
      )
    ).toEqual({
      status: 502,
      code: "provider_error",
      message:
        "The model provider failed (503): No available accounts: no available accounts",
    });
  });

  it("leaves everything that is not a provider reply alone", () => {
    expect(describeProviderFailure("session not found")).toBeUndefined();
    expect(describeProviderFailure("200 ok")).toBeUndefined();
    expect(describeProviderFailure("4040 widgets")).toBeUndefined();
  });

  it("recognizes Pi's provider prefix without echoing a gateway's private catalog", () => {
    const failure = describeProviderFailure(
      'magpie API error (404): {"code":null,"message":"magpie knows no model old. Name a model as provider/model (as /v1/models lists it).","type":"not_found_error"}'
    );
    expect(failure).toMatchObject({ status: 502, code: "model_not_found" });
    expect(failure?.message).not.toContain("old");
    expect(
      describeProviderFailure("gateway API error (404): missing endpoint")?.code
    ).toBe("provider_error");
    expect(
      describeProviderFailure("gateway API error (429): busy")?.status
    ).toBe(429);
    expect(
      describeProviderFailure("gateway API error (401): invalid")?.code
    ).toBe("provider_auth_failed");
  });
});
