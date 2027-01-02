import { ExtensionIcon } from "./ExtensionDetails.tsx";
import "./directory.css";
import { useTablePaging } from "../../shared/Pager.tsx";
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
  const { language, t } = useAdminLocale();
  const paging = useTablePaging();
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
            className="card-grid"
            rowKey="thebeSessionId"
            dataSource={sessions ?? []}
            loading={!sessions}
            pagination={paging(sessions?.length ?? 0)}
            showHeader={false}
            columns={[
              {
                dataIndex: "thebeSessionId",
                render: (id: string, row: AcpSession) => (
                  <div className="compact-directory-entry">
                    <div className="entity-head">
                      <ExtensionIcon name={row.title || id} />
                      <strong>{row.title || "—"}</strong>
                    </div>
                    <Typography.Text copyable>{id}</Typography.Text>
                    <Typography.Text type="secondary">
                      {t("Last active")} · {when(row.lastActiveAt, language)}
                    </Typography.Text>
                  </div>
                ),
              },
            ]}
            empty={<Empty description={t("No ACP sessions yet.")} />}
          />
        )}
      </Card>
    </>
  );
}
