import { useEffect, useRef, useState } from "react";
import { Banner, Button, Modal, Tag } from "@douyinfe/semi-ui-19";
import type { AdminApi } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { decideOnce, mainApproval, type Approval } from "./approval.ts";

export function MainApproval({
  api,
  sessionId,
  updatedAt,
  running,
  waiting,
}: {
  api: AdminApi;
  sessionId: string;
  updatedAt: Date | null;
  running: boolean;
  waiting: boolean;
}) {
  const { t } = useAdminLocale();
  const [request, setRequest] = useState<Approval>();
  const [deciding, setDeciding] = useState(false);
  const [offline, setOffline] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [deferred, setDeferred] = useState<string>();
  const submitting = useRef(false);
  const id = request?.id;
  useEffect(() => {
    if (deciding) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const { permissions } = await api("/v1/permissions");
        if (stopped || submitting.current) return;
        if (!Array.isArray(permissions))
          throw new Error("Invalid permission list");
        const pending = permissions
          .map((permission) => mainApproval(permission, sessionId))
          .filter((p): p is Approval => !!p);
        // Do not replace the request under the pointer when another task queues.
        setRequest(pending.find((p) => p.id === id) ?? pending[0]);
        setOffline(false);
      } catch {
        if (!stopped) setOffline(true);
      } finally {
        if (!stopped && (running || id || waiting))
          timer = setTimeout(check, 3000);
      }
    }
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [api, sessionId, running, waiting, updatedAt, id, deciding]);

  async function decide(response: "allow" | "deny") {
    if (!request || submitting.current || offline) return;
    submitting.current = true;
    setDeciding(true);
    setFailed(undefined);
    try {
      await decideOnce(api, request, response);
      setRequest(undefined);
    } catch {
      setFailed(request.id);
    } finally {
      submitting.current = false;
      setDeciding(false);
    }
  }

  const unavailable = t("Cannot verify pending approvals. Reconnecting…");
  if (!request)
    return offline && waiting ? (
      <Banner type="warning" description={unavailable} closeIcon={null} />
    ) : null;
  const connect = request.kind === "connect";
  if (deferred === request.id)
    return (
      <Button onClick={() => setDeferred(undefined)}>
        {t("Review request")} · {request.toolName}
      </Button>
    );
  return (
    <Modal
      key={request.id}
      title={t(
        connect ? "Connect this MCP service?" : "Allow this action once?"
      )}
      visible
      maskClosable={false}
      closable={false}
      closeOnEsc={false}
      okText={t(connect ? "Approve connection" : "Allow once")}
      cancelText={t("Decline")}
      confirmLoading={deciding}
      okButtonProps={{ disabled: offline }}
      cancelButtonProps={{ disabled: deciding || offline }}
      onOk={() => void decide("allow")}
      onCancel={() => void decide("deny")}
    >
      <div style={{ overflowWrap: "anywhere" }}>
        {request.highRisk && <Tag color="orange">{t("High risk")}</Tag>}
        {request.kind === "connect" ? (
          <>
            <p>
              <strong>{request.name}</strong>
            </p>
            <p>
              <code>{request.url}</code>
            </p>
            <p>
              {t(
                "Core will save this server and check its tools. New Code Mode sessions can use it. This approval does not grant automatic access to its tools."
              )}
            </p>
          </>
        ) : (
          <>
            <p>
              <code>{request.toolName}</code>
            </p>
            {request.kind === "mediary" ? (
              <>
                <p>
                  <strong>
                    {request.query}
                    {"year" in request ? " (" + request.year + ")" : ""}
                  </strong>{" "}
                  · TMDB {request.tmdbId}
                </p>
                <p>
                  {"resume" in request ? (
                    request.resume ? (
                      t(
                        "Resume from the saved order without transferring again"
                      )
                    ) : (
                      t("Transfer this movie")
                    )
                  ) : request.type === "movie" ? (
                    t("Acquire this movie")
                  ) : (
                    <strong>
                      {t("Acquire the entire season")} · S{request.season}
                    </strong>
                  )}
                </p>
                <p>
                  {"resume" in request && request.resume
                    ? t("Original drive")
                    : t("Mediary chooses the release. Destination drive")}{" "}
                  · <strong>{request.drive}</strong>
                </p>
                {"resume" in request && (
                  <p>
                    {t(
                      "Add STRM and NFO files and refresh the configured Emby folder only"
                    )}
                  </p>
                )}
              </>
            ) : request.kind === "subtitle" ? (
              <>
                <p>
                  <strong>
                    {request.title} · S{request.season}E{request.episode}
                  </strong>
                </p>
                <p>
                  {request.width} px · {request.cues} {t("subtitle cues")} ·{" "}
                  {request.sourceId}
                </p>
                <p>
                  {t(
                    "Add one Chinese-labelled SRT from another version of this episode and refresh this Emby entry. Keep all originals. Timing may differ."
                  )}
                </p>
              </>
            ) : request.kind === "episode" ? (
              <>
                <p>
                  <strong>
                    {request.title} · S{request.season}E{request.episode}
                  </strong>
                </p>
                <p>
                  {request.alternate
                    ? t(
                        "Add one alternate video and a new playback entry. Keep existing versions and subtitles."
                      )
                    : t(
                        "Check the preview in chat. This may save the video and subtitles, create a playback entry and notify Emby."
                      )}
                </p>
              </>
            ) : (
              <pre
                style={{
                  whiteSpace: "pre-wrap",
                  maxHeight: "36vh",
                  overflow: "auto",
                }}
              >
                {request.summary || t("No argument summary available.")}
              </pre>
            )}
            <p>
              {t(
                "Only this request will be allowed. Decline if the details are incomplete or unexpected."
              )}
            </p>
          </>
        )}
      </div>
      {(offline || failed === request.id) && (
        <Banner
          type="danger"
          description={
            offline
              ? unavailable
              : t("Decision unconfirmed. Check the request before retrying.")
          }
          closeIcon={null}
        />
      )}
      <Button
        theme="borderless"
        disabled={deciding}
        onClick={() => setDeferred(request.id)}
      >
        {t("Review later")}
      </Button>
    </Modal>
  );
}
