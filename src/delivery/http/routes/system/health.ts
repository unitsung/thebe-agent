import { json, readJson } from "../../http-helpers.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import {
  DeviceRevokedError,
  parseDeviceCategories,
} from "../../access/devices.ts";
import { QuietHoursError } from "../../../../agent/communication/notifications/quiet-hours.ts";
import { decodeSegment } from "../../protocol/parsing.ts";
import { handleCompatibility } from "./compat.ts";
import { exportPushHistory } from "./push-history-export.ts";
import type { NotificationDeliveryRecord } from "../../../../agent/communication/notifications/types.ts";

type DeviceDelivery = {
  latestTest?: NotificationDeliveryRecord;
  latestAlert?: NotificationDeliveryRecord;
  lastFailure?: NotificationDeliveryRecord;
};

function deviceDeliveries(rows: NotificationDeliveryRecord[]) {
  const summaries = new Map<string, DeviceDelivery>();
  for (const { attempts: _attempts, ...row } of rows) {
    const summary = summaries.get(row.targetId) ?? {};
    if (row.eventId.startsWith("device-test-")) summary.latestTest ??= row;
    else summary.latestAlert ??= row;
    if (row.status === "failed" && !row.nextAttemptAt)
      summary.lastFailure ??= row;
    summaries.set(row.targetId, summary);
  }
  return summaries;
}

/** Health, event collection, device-registration, and legacy message routes. */
export async function handleHealthEventsCompatibility(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const { request, path, parts, agent, deviceRegistry } = context;
  if (request.method === "GET" && path === "/v1/health") {
    const sources = context.agent?.sourceHealth?.() ?? [];
    const im = context.im ? await context.im.summary() : undefined;
    return json({
      ok: true,
      version: context.version,
      runtimeId: context.agent?.runtime.runtimeId ?? null,
      capabilities: [
        ...(context.agent
          ? ["tickets", "main-session", "policy", "decisions"]
          : []),
        ...(context.mcpOAuth ? ["mcp-oauth"] : []),
        ...(context.notifications ? ["notifications"] : []),
        ...(im && im.channels.length > 0 ? ["im"] : []),
        ...(sources.length > 0 ? ["sources"] : []),
      ],
      ...(sources.length > 0 ? { sources } : {}),
      ...(im && im.channels.length > 0 ? { im } : {}),
      ...(context.pushOutbox ? { push: context.pushOutbox.status() } : {}),
    });
  }
  if (
    request.method === "GET" &&
    (path === "/v1/events" || path === "/v1/event")
  ) {
    return json({ events: agent ? agent.recentEvents() : [] });
  }
  if (request.method === "GET" && path === "/v1/push/identity") {
    const { pushIdentity } = context;
    const support = await context.pushOutbox?.capabilities?.();
    const invitationsAvailable =
      pushIdentity?.signPairingChallenge &&
      pushIdentity.invitations &&
      URL.parse(pushIdentity.relayUrl)?.protocol === "https:";
    return json({
      ok: true,
      available: pushIdentity !== undefined,
      publicKey: pushIdentity?.publicKey ?? null,
      relayUrl: pushIdentity?.relayUrl ?? null,
      ...(pushIdentity?.signPairingChallenge ? { pairingRequired: true } : {}),
      ...(invitationsAvailable ? { invitationsAvailable: true } : {}),
      ...support,
    });
  }
  if (
    request.method === "POST" &&
    (path === "/v1/push/pairing-proof" || path === "/v1/push/invitations")
  ) {
    const { pushIdentity, caller } = context;
    if (!pushIdentity?.signPairingChallenge) return undefined;
    if (!caller || caller.scopes) {
      return json(
        {
          ok: false,
          error: "Full-access Core token required",
          code: "unauthorized",
        },
        caller ? 403 : 401
      );
    }
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (path === "/v1/push/invitations") {
      const origin = URL.parse(
        request.headers.get("origin") ?? context.url.origin
      );
      const host = request.headers.get("host") ?? context.url.host;
      if (
        !origin ||
        origin.protocol !== "https:" ||
        origin.host !== host ||
        origin.username ||
        origin.password ||
        origin.pathname !== "/" ||
        origin.search ||
        origin.hash ||
        URL.parse(pushIdentity.relayUrl)?.protocol !== "https:"
      ) {
        return json(
          {
            ok: false,
            error:
              "Pairing invitations require the Core HTTPS origin and an HTTPS Relay",
          },
          400
        );
      }
      if (!pushIdentity.invitations) return undefined;
      const invite = pushIdentity.invitations.issue(origin.origin);
      return invite
        ? json(invite, 201, { "cache-control": "no-store" })
        : json({ ok: false, error: "Too many active invitations" }, 429);
    }
    const { challenge, invitationId, fingerprint } = await readJson(request);
    if (
      typeof challenge !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
      Buffer.from(challenge, "base64url").toString("base64url") !== challenge
    ) {
      return json(
        {
          ok: false,
          error:
            "Challenge must be a canonical base64url-encoded 32-byte value",
          code: "invalid_challenge",
        },
        400
      );
    }
    if (invitationId !== undefined || fingerprint !== undefined) {
      if (
        typeof invitationId !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(invitationId) ||
        typeof fingerprint !== "string" ||
        !/^[a-f0-9]{64}$/.test(fingerprint)
      ) {
        return json({ ok: false, error: "Invalid pairing invitation" }, 400);
      }
      const result = pushIdentity.invitations?.consume(
        invitationId,
        fingerprint
      );
      if (result === "mismatch")
        return json(
          { ok: false, error: "Core fingerprint does not match" },
          403
        );
      if (result !== "accepted")
        return json(
          { ok: false, error: "Pairing invitation expired or used" },
          410
        );
    }
    return json(
      {
        publicKey: pushIdentity.publicKey,
        signature: pushIdentity.signPairingChallenge(challenge),
      },
      200,
      { "cache-control": "no-store" }
    );
  }
  if (path === "/v1/push/quiet-hours") {
    const { quietHours } = context;
    if (!quietHours) {
      return json({ ok: false, error: "quiet hours unavailable" }, 503);
    }
    if (request.method === "GET") {
      return json({ quietHours: (await quietHours.get()) ?? null });
    }
    if (request.method === "PUT") {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      try {
        // `null` (or leaving it out) turns quiet hours off.
        return json({
          quietHours: (await quietHours.set(body.quietHours)) ?? null,
        });
      } catch (error) {
        if (error instanceof QuietHoursError) {
          return json(
            { ok: false, error: error.message, code: "invalid_quiet_hours" },
            400
          );
        }
        throw error;
      }
    }
    return json(
      { ok: false, error: "Use GET or PUT", code: "method_not_allowed" },
      405
    );
  }
  if (
    request.method === "GET" &&
    parts.length === 5 &&
    parts[0] === "v1" &&
    parts[1] === "push" &&
    parts[2] === "devices" &&
    parts[4] === "history-export"
  )
    return exportPushHistory(context);
  if (
    request.method === "POST" &&
    parts.length === 5 &&
    parts[1] === "push" &&
    parts[2] === "devices" &&
    parts[4] === "test"
  ) {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!context.pushOutbox?.sendTest)
      return json({ ok: false, error: "Device test unavailable" }, 503);
    const decodedId = decodeSegment(parts[3], "device id");
    if (!decodedId.ok) return decodedId.response;
    const device = (await deviceRegistry?.list())?.find(
      (entry) => entry.registrationId === decodedId.value
    );
    if (!device?.relayDeviceId)
      return json({ ok: false, error: "Paired device not found" }, 404);
    if (!(await context.pushOutbox.capabilities?.(true))?.testPushAvailable)
      return json(
        {
          ok: false,
          code: "relay_test_unavailable",
          error: "Relay support for test pushes was not confirmed",
        },
        503
      );
    return json(
      { id: await context.pushOutbox.sendTest(device.relayDeviceId) },
      202
    );
  }
  if (path === "/v1/push/devices" && request.method === "GET") {
    if (!deviceRegistry)
      return json({ ok: false, error: "Device registry unavailable" }, 503);
    const devices = await deviceRegistry.listManaged();
    const summaries = deviceDeliveries(
      context.pushOutbox?.history?.(Number.MAX_SAFE_INTEGER, devices) ?? []
    );
    return json({
      devices: devices.map((device) => ({
        ...device,
        delivery: device.relayDeviceId
          ? summaries.get(device.relayDeviceId)
          : undefined,
        revocationCheck:
          device.revocation === "pending"
            ? context.pushOutbox?.revocationCheck?.(device.registrationId)
            : undefined,
      })),
    });
  }
  if (
    parts.length === 4 &&
    parts[1] === "push" &&
    parts[2] === "devices" &&
    (request.method === "DELETE" || request.method === "PATCH")
  ) {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!deviceRegistry)
      return json({ ok: false, error: "Device registry unavailable" }, 503);
    const decodedId = decodeSegment(parts[3], "device id");
    if (!decodedId.ok) return decodedId.response;
    const deviceId = decodedId.value;
    if (request.method === "DELETE") {
      const device = await deviceRegistry.revoke(
        deviceId,
        !context.pushOutbox?.syncRevocations
      );
      if (!device) return json({ ok: false, error: "Device not found" }, 404);
      if (device.revocation === "pending")
        void context.pushOutbox?.syncRevocations?.();
      return json({ device }, device.revocation === "pending" ? 202 : 200);
    }
    const { alias, ticketAlerts } = await readJson(request);
    if (
      (alias !== undefined &&
        (typeof alias !== "string" || alias.length > 80)) ||
      (ticketAlerts !== undefined && typeof ticketAlerts !== "boolean")
    ) {
      return json({ ok: false, error: "Invalid device settings" }, 400);
    }
    if (ticketAlerts === true) {
      if (
        !(await deviceRegistry.list()).some(
          (device) => device.registrationId === deviceId && device.relayDeviceId
        )
      )
        return json({ ok: false, error: "Paired device not found" }, 404);
      if (
        !(await context.pushOutbox?.capabilities?.(true))?.ticketAlertsAvailable
      )
        return json(
          {
            ok: false,
            code: "relay_tickets_unavailable",
            error: "Relay support for Ticket alerts was not confirmed",
          },
          503
        );
    }
    const device = await deviceRegistry.update(deviceId, {
      alias: alias?.trim(),
      ticketAlerts,
    });
    return device
      ? json({ device })
      : json({ ok: false, error: "Device not found" }, 404);
  }
  if (request.method === "GET" && path === "/v1/devices") {
    if (!deviceRegistry) {
      return json({ ok: false, error: "device registry unavailable" }, 503);
    }
    return json({ devices: await deviceRegistry.list() });
  }
  if (request.method === "POST" && path === "/v1/devices") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    const body = await readJson(request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const platform =
      typeof body.platform === "string"
        ? body.platform.trim().toLowerCase()
        : "";
    if (!token || token.length > 512) {
      return json(
        {
          ok: false,
          error: "token is required and must be at most 512 characters",
        },
        400
      );
    }
    if (platform !== "ios") {
      return json({ ok: false, error: "platform must be 'ios'" }, 400);
    }
    const categoryResult = parseDeviceCategories(body.categories);
    if (!categoryResult.ok) {
      return json({ ok: false, error: categoryResult.error }, 400);
    }
    const deviceId =
      typeof body.deviceId === "string" && body.deviceId.trim()
        ? body.deviceId.trim()
        : undefined;
    const relayDeviceId =
      typeof body.relayDeviceId === "string" && body.relayDeviceId.trim()
        ? body.relayDeviceId.trim()
        : undefined;
    if (relayDeviceId && relayDeviceId.length > 128) {
      return json(
        { ok: false, error: "relayDeviceId must be at most 128 characters" },
        400
      );
    }
    if (!deviceRegistry) {
      return json({ ok: false, error: "device registry unavailable" }, 503);
    }
    try {
      const registration = await deviceRegistry.register({
        token,
        platform,
        deviceId,
        alias:
          typeof body.alias === "string"
            ? body.alias.trim().slice(0, 80) || undefined
            : undefined,
        relayDeviceId,
        categories: categoryResult.categories,
      });
      return json({ ok: true, registered: true, ...registration });
    } catch (error) {
      if (error instanceof DeviceRevokedError)
        return json({ ok: false, error: error.message }, 410);
      throw error;
    }
  }
  if (
    request.method === "DELETE" &&
    parts.length === 3 &&
    parts[0] === "v1" &&
    parts[1] === "devices"
  ) {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!deviceRegistry) {
      return json({ ok: false, error: "device registry unavailable" }, 503);
    }
    const registrationId = parts[2];
    if (!registrationId) return json({ ok: false }, 404);
    const removed = await deviceRegistry.remove(registrationId);
    if (!removed) return json({ ok: false }, 404);
    return json({ ok: true, removed: true, registrationId });
  }
  if (request.method === "POST" && path === "/v1/messages") {
    return handleCompatibility(context);
  }
  return undefined;
}
