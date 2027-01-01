import "./directory.css";
import { useCompactTable } from "../../shared/useCompactTable.ts";
import { useState, useEffect } from "react";
import {
  Banner,
  Card,
  Collapse,
  Empty,
  Input,
  Table,
  Typography,
  CodeHighlight,
} from "@douyinfe/semi-ui-19";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { when, type AdminApi } from "../../shared/types.ts";

type AcpSession = {
  thebeSessionId: string;
  title?: string;
  lastActiveAt?: string;
};

export function Acp({
  apiCall,
  updatedAt,
}: {
  apiCall: AdminApi;
  updatedAt: Date | null;
}) {
  const compact = useCompactTable(820);
  const { language, t } = useAdminLocale();
  const [workspace, setWorkspace] = useState("");
  const [sessions, setSessions] = useState<AcpSession[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setSessions(undefined);
    void apiCall("/v1/session")
      .then(({ sessions }) => {
        if (!Array.isArray(sessions)) throw new Error("Unavailable");
        if (active) setSessions(sessions.filter((row) => row.acpWorkspaceId));
      })
      .catch((reason) => {
        if (active) setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt]);
  const config = JSON.stringify(
    {
      command: "thebe-acp",
      args: [],
      ...(workspace.trim()
        ? { env: { THEBE_WORKSPACE_DIR: workspace.trim() } }
        : {}),
    },
    null,
    2
  );
  return (
    <>
      <Card title="Agent Client Protocol">
        <div className="acp-settings">
          <Typography.Paragraph>
            {t(
              "Run thebe-acp through a local stdio client. The workspace must match the Agent configuration."
            )}
          </Typography.Paragraph>
          <Collapse>
            <Collapse.Panel itemKey="workspace" header={t("Workspace path")}>
              <Input
                aria-label={t("Workspace path")}
                placeholder={t("Workspace path")}
                value={workspace}
                onChange={setWorkspace}
              />
            </Collapse.Panel>
          </Collapse>
          <CodeHighlight
            language="javascript"
            code={config}
            lineNumber={false}
          />
          <Typography.Text copyable={{ content: config }}>
            {t("Copy configuration")}
          </Typography.Text>
        </div>
      </Card>
      <Card title={t("ACP sessions")}>
        {error ? (
          <Banner type="danger" description={t(error)} />
        ) : (
          <Table
            rowKey="thebeSessionId"
            scroll={
              !compact && sessions?.length
                ? { x: "max(100%, 640px)" }
                : undefined
            }
            dataSource={sessions ?? []}
            loading={!sessions}
            pagination={
              sessions && sessions.length > 10 ? { pageSize: 10 } : false
            }
            showHeader={!compact && Boolean(sessions?.length)}
            columns={
              compact
                ? [
                    {
                      dataIndex: "thebeSessionId",
                      render: (id: string, row: AcpSession) => (
                        <div className="compact-directory-entry">
                          <strong>{row.title || "—"}</strong>
                          <Typography.Text copyable>{id}</Typography.Text>
                          <Typography.Text type="secondary">
                            {when(row.lastActiveAt, language)}
                          </Typography.Text>
                        </div>
                      ),
                    },
                  ]
                : [
                    {
                      title: "ID",
                      dataIndex: "thebeSessionId",
                      render: (id: string) => (
                        <Typography.Text copyable>{id}</Typography.Text>
                      ),
                    },
                    {
                      title: t("Name"),
                      dataIndex: "title",
                      render: (title?: string) => title || "—",
                    },
                    {
                      title: t("Last active"),
                      dataIndex: "lastActiveAt",
                      render: (time?: string) => when(time, language),
                    },
                  ]
            }
            empty={<Empty description={t("No ACP sessions yet.")} />}
          />
        )}
      </Card>
    </>
  );
}
