import { useState } from "react";
import { Button, Modal, Typography } from "@douyinfe/semi-ui-19";
import { IconFile, IconDownload } from "@douyinfe/semi-icons";
import { saveBlob } from "../../shared/download.ts";
import type { AdminApi } from "../../shared/types.ts";
import { useTaskLabels } from "./labels.ts";

export function Artifact({ apiCall, id }: { apiCall: AdminApi; id: string }) {
  const { copy } = useTaskLabels();
  const [content, setContent] = useState<string>(),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  async function read() {
    setBusy(true);
    setFailed(false);
    try {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Error();
      const data = await apiCall(
        "/v1/artifacts/" + encodeURIComponent(id) + "/content"
      );
      if (
        (data.artifact as { artifactId?: string } | undefined)?.artifactId !==
          id ||
        typeof data.content !== "string"
      )
        throw Error();
      setContent(data.content);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <Button
        theme="borderless"
        icon={<IconFile />}
        loading={busy}
        onClick={() => void read()}
      >
        {copy("查看产物", "View artifact")}
      </Button>
      {failed && (
        <Typography.Text type="secondary">
          {copy("产物不可用或已过期", "Artifact unavailable or expired")}
        </Typography.Text>
      )}
      <Modal
        visible={content !== undefined}
        title={copy("工单产物", "Task artifact")}
        onCancel={() => setContent(undefined)}
        footer={
          <Button
            icon={<IconDownload />}
            onClick={() => {
              if (content !== undefined)
                saveBlob(
                  id + ".txt",
                  new Blob([content], { type: "text/plain;charset=utf-8" })
                );
            }}
          >
            {copy("下载文本", "Download text")}
          </Button>
        }
      >
        <Typography.Text copyable>{id}</Typography.Text>
        <pre
          style={{
            maxHeight: "55vh",
            overflow: "auto",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {content}
        </pre>
      </Modal>
    </div>
  );
}
