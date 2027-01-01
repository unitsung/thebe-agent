import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Card,
  Empty,
  Input,
  Modal,
  Radio,
  RadioGroup,
  Space,
  Spin,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconEdit,
  IconLink,
  IconPulse,
  IconRefresh,
  IconSearch,
  IconServer,
} from "@douyinfe/semi-icons";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useTaskLabels } from "../tasks/labels.ts";
import { when, type AdminApi } from "../../shared/types.ts";
import {
  failure,
  host,
  safe,
  services,
  saveMachine,
  serviceCheck,
  type Service,
  type Host,
} from "./MachinesData.ts";
import {
  configuration,
  type Config,
  type SettingsTab,
} from "./MachinesConfig.ts";
import { MachinesHost } from "./MachinesHost.tsx";
import { MachinesEditor } from "./MachinesEditor.tsx";
import "./machines.css";

type Tab = "host" | "services" | SettingsTab;
type Result = { host: Host } | { list: Service[] } | { config: Config };
export type MachineProps = {
  api: AdminApi;
  busy: boolean;
  paused: boolean;
  filter: string;
  perform: (
    operation: (active: () => boolean) => Promise<string>,
    reload?: boolean
  ) => Promise<boolean>;
};
type Props = {
  apiCall: AdminApi;
  paused: boolean;
  onPair: () => void;
  onPending: () => void;
  onMcp: () => void;
};
export function Machines({ apiCall, paused, onPair, onPending, onMcp }: Props) {
  const { copy, t } = useTaskLabels();
  const [tab, select] = useState<Tab>("host");
  const [revision, refresh] = useState(0);
  const [query, search] = useState("");
  const [data, setData] = useState<Result>();
  const [problem, fail] = useState("");
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const lock = useRef(false);
  const current = useRef(0);
  const suspended = useRef(paused);
  suspended.current = paused;
  const tabs = {
    host: copy("主机与容器", "Host"),
    services: copy("服务", "Services"),
    storage: copy("存储", "Storage"),
    integrations: copy("集成", "Integrations"),
  };
  useEffect(() => {
    const ticket = ++current.current;
    setLoading(true);
    setData(undefined);
    fail("");
    const read = async (): Promise<Result> =>
      tab === "host"
        ? { host: await host(apiCall) }
        : tab === "services"
          ? { list: await services(apiCall) }
          : { config: await configuration(apiCall, tab) };
    void read()
      .then(
        (next) => {
          if (ticket === current.current) setData(next);
        },
        (error) => {
          if (ticket === current.current) fail(failure(error, copy));
        }
      )
      .finally(() => {
        if (ticket === current.current) setLoading(false);
      });
    return () => {
      current.current++;
    };
  }, [apiCall, revision, tab]);
  const perform: MachineProps["perform"] = async (operation, reload = true) => {
    if (lock.current || loading) return false;
    const ticket = current.current;
    lock.current = true;
    setBusy(true);
    report("");
    fail("");
    try {
      const summary = await operation(
        () => current.current === ticket && !suspended.current
      );
      if (ticket !== current.current) return false;
      report(summary);
      if (reload) refresh((n) => n + 1);
      return true;
    } catch (error) {
      if (ticket === current.current) fail(failure(error, copy));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const common = {
    api: apiCall,
    busy,
    paused,
    perform,
    filter: query.trim().toLocaleLowerCase(),
  };
  return (
    <section className="machine-page">
      <PageActions>
        <PageAction
          icon={<IconRefresh />}
          label={t("Refresh")}
          loading={loading}
          disabled={busy || loading}
          onClick={() => {
            report("");
            refresh((n) => n + 1);
          }}
        />
        <PageAction
          icon={<IconServer />}
          label={t("MCP")}
          disabled={busy}
          onClick={onMcp}
        />
        <PageAction
          icon={<IconLink />}
          label={t("App push")}
          disabled={busy}
          onClick={onPair}
        />
      </PageActions>
      <div className="toolbar">
        <RadioGroup
          className="machine-tabs"
          type="button"
          aria-label={copy("资源视图", "Resource view")}
          value={tab}
          disabled={busy}
          onChange={(e) => {
            select(e.target.value);
            search("");
            report("");
          }}
        >
          {Object.entries(tabs).map(([id, name]) => (
            <Radio key={id} value={id}>
              {name}
            </Radio>
          ))}
        </RadioGroup>
        <Input
          prefix={<IconSearch />}
          showClear
          value={query}
          onChange={search}
          aria-label={t("Search")}
          placeholder={t("Search")}
        />
      </div>
      {message && (
        <div role="status">
          <Banner
            type="info"
            description={message}
            onClose={() => report("")}
          />
        </div>
      )}
      {problem && (
        <Banner type="warning" description={problem} onClose={() => fail("")} />
      )}
      {loading ? (
        <Spin />
      ) : (
        data &&
        ("host" in data ? (
          <MachinesHost {...common} value={data.host} onPending={onPending} />
        ) : "list" in data ? (
          <ServiceGroups {...common} rows={data.list} />
        ) : (
          <MachinesEditor {...common} config={data.config} />
        ))
      )}
    </section>
  );
}
function ServiceGroups({
  api,
  busy,
  paused,
  perform,
  filter,
  rows,
}: MachineProps & { rows: Service[] }) {
  const { copy, t, language } = useTaskLabels();
  const [editing, edit] = useState<Service>();
  const [name, change] = useState("");
  const [failed, show] = useState(false);
  const groups = new Map<string, Service[]>();
  for (const row of rows) {
    if (
      ![row.id, row.kind, row.via, row.machine]
        .join(" ")
        .toLocaleLowerCase()
        .includes(filter)
    )
      continue;
    const group = groups.get(row.machine) ?? [];
    group.push(row);
    groups.set(row.machine, group);
  }
  const label = copy("主机名称", "Host name");
  const check = copy("检查连接", "Test connection");
  const labels: Record<string, string> = {
    online: copy("在线", "Online"),
    offline: copy("离线", "Offline"),
    disabled: t("Disabled"),
    unauthorized: copy("凭据无效", "Unauthorized"),
    no_schema: copy("缺少接口文档", "Schema missing"),
    error: t("Failed"),
  };
  if (!groups.size)
    return (
      <Empty
        description={
          rows.length
            ? t("No matching items")
            : copy(
                "暂无连接。可在存储和集成中添加服务。",
                "No connections. Add services in Storage and Integrations."
              )
        }
      />
    );
  return (
    <>
      {[...groups].map(([machine, items]) => (
        <Card key={machine} title={machine || copy("未分配主机", "Unassigned")}>
          {items.map((row) => (
            <article className="machine-line" key={row.id}>
              <div>
                <strong>{row.id}</strong>
                <small>
                  {row.kind} · {row.via} · {row.source}{" "}
                  {row.checkedAt && " · " + when(row.checkedAt, language)}
                </small>
              </div>
              <Space wrap>
                <Tag color={row.status === "online" ? "green" : "grey"}>
                  {row.disabled
                    ? t("Disabled")
                    : (labels[row.status] ?? copy("未检查", "Unchecked"))}
                </Tag>
                {row.canCheck && !row.disabled && (
                  <PageAction
                    icon={<IconPulse />}
                    label={check + " · " + row.id}
                    disabled={busy || paused}
                    onClick={() =>
                      void perform(
                        async () =>
                          row.id +
                          " · " +
                          ((await serviceCheck(api, row))
                            ? copy("在线", "Online")
                            : copy("检查失败", "Check failed"))
                      )
                    }
                  />
                )}
                <PageAction
                  icon={<IconEdit />}
                  label={label + " · " + row.id}
                  disabled={busy || paused}
                  onClick={() => {
                    show(false);
                    change(row.machine);
                    edit(row);
                  }}
                />
              </Space>
            </article>
          ))}
        </Card>
      ))}
      {editing && (
        <Modal
          visible
          width="min(460px,94vw)"
          title={label + " · " + editing.id}
          onCancel={() => {
            if (!busy) edit(undefined);
          }}
          cancelText={t("Cancel")}
          okText={t("Save")}
          confirmLoading={busy}
          okButtonProps={{
            disabled:
              busy ||
              paused ||
              name.trim() === editing.machine ||
              safe(name) !== name.trim(),
          }}
          onOk={async () => {
            if (
              !paused &&
              (await perform(async (active) => {
                await saveMachine(api, editing, name, active);
                return t("Saved");
              }))
            )
              edit(undefined);
            else show(true);
          }}
        >
          <Input
            aria-label={label}
            value={name}
            onChange={change}
            maxLength={80}
            disabled={busy}
          />
          <p>
            {copy(
              "留空解除分组，不修改服务器主机名。",
              "Leave blank to ungroup. The server hostname stays unchanged."
            )}
          </p>
          {failed && (
            <Banner
              type="warning"
              description={copy(
                "无法确认保存结果，请刷新核对。",
                "Save unconfirmed. Refresh to check."
              )}
            />
          )}
        </Modal>
      )}
    </>
  );
}
