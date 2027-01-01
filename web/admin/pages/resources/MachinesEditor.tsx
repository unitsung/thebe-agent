import { useState } from "react";
import {
  Banner,
  Card,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  TextArea,
} from "@douyinfe/semi-ui-19";
import {
  IconPlus,
  IconDelete,
  IconEdit,
  IconPulse,
  IconStar,
} from "@douyinfe/semi-icons";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useTaskLabels } from "../tasks/labels.ts";
import type { MachineProps } from "./Machines.tsx";
import {
  applyConfig,
  configPatch,
  storageFields,
  testConfig,
  masks,
  type Config,
  type Edit,
  type Connection,
  type Draft,
} from "./MachinesConfig.ts";

type Editor = { item: Connection; action: Edit; create: boolean };
const blank: Connection = {
  id: "",
  type: "local",
  source: "none",
  address: "",
  roots: [],
  username: "",
  tokenId: "",
  stored: [],
  fields: [],
  needsRestart: false,
};
export function MachinesEditor({
  config,
  api,
  busy,
  paused,
  perform,
  filter,
}: MachineProps & { config: Config }) {
  const { copy, t } = useTaskLabels();
  const [draft, setDraft] = useState<Editor>();
  const [values, fill] = useState<Draft>({});
  const [error, fail] = useState(false);
  const editing = draft?.item,
    storage = config.tab === "storage";
  function edit(item: Connection, action: Edit = "save", create = false) {
    fill({});
    fail(false);
    setDraft({ item, action, create });
  }
  function update(change: Partial<Connection>) {
    if (draft) setDraft({ ...draft, item: { ...draft.item, ...change } });
  }
  function close() {
    setDraft(undefined);
    fill({});
    fail(false);
  }
  const blocked = busy || paused;
  const titles = {
    save: t("Save"),
    delete: t("Delete"),
    default: copy("设为默认", "Set as default"),
  };
  const add = copy("添加存储", "Add storage");
  const test = copy("测试连接", "Test connection");
  const items = config.items.filter((item) =>
    [item.id, item.type, item.source]
      .join(" ")
      .toLocaleLowerCase()
      .includes(filter)
  );
  const label = copy("服务地址", "Service URL");
  const labels = {
    username: copy("用户名", "Username"),
    password: copy("密码", "Password"),
    token: "Token",
    secret: "RPC secret",
    apiKey: "API key",
    tokenId: "Token ID",
  };
  let valid = false;
  if (draft) {
    try {
      configPatch(config, draft.item, draft.action, values, draft.create);
      valid = true;
    } catch {
      valid = false;
    }
  }
  async function save() {
    if (!draft || blocked || !valid) return;
    const ok = await perform(async () => {
      const restart = await applyConfig(
        api,
        config,
        draft.item,
        draft.action,
        values,
        draft.create
      );
      return restart
        ? copy("已保存，重启 Core 后生效。", "Saved. Restart Core to apply.")
        : t("Saved");
    });
    if (ok) close();
    else {
      fail(true);
      fill({});
    }
  }
  const secretField = (key: string) => Object.hasOwn(masks, key);
  return (
    <>
      {storage && (
        <PageActions>
          <PageAction
            label={add}
            disabled={blocked || !config.writable}
            icon={<IconPlus />}
            onClick={() => edit(blank, "save", true)}
          />
        </PageActions>
      )}
      {!config.writable && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            config.environment
              ? copy(
                  "存储由环境变量管理，请在宿主机修改。",
                  "Manage environment storage on the host."
                )
              : copy(
                  "缺少配置版本或配置有误，请先在宿主机检查。",
                  "Missing revision or configuration issue. Check the host first."
                )
          }
        />
      )}
      <Card
        title={
          storage
            ? copy("文件存储", "File storage")
            : copy("服务配置", "Service settings")
        }
      >
        {!items.length ? (
          <Empty
            description={
              config.items.length
                ? t("No matching items")
                : copy("尚未添加存储。", "No storage configured.")
            }
          />
        ) : (
          items.map((item) => {
            const editable = config.writable && item.source !== "env";
            return (
              <article key={item.id} className="machine-line">
                <div>
                  <Space wrap>
                    <strong>{item.id}</strong>
                    {storage && <Tag>{item.type}</Tag>}
                    {storage && config.defaultId === item.id && (
                      <Tag color="blue">{copy("默认", "Default")}</Tag>
                    )}
                    <Tag color={item.source === "none" ? "grey" : "green"}>
                      {item.source === "none"
                        ? copy("未配置", "Not configured")
                        : item.source === "env"
                          ? copy("环境变量", "Environment")
                          : copy("已配置", "Configured")}
                    </Tag>
                  </Space>
                  {item.address && <small>{new URL(item.address).host}</small>}
                  {item.type === "local" && (
                    <small>
                      {copy("根目录", "Roots")} · {item.roots.length}
                    </small>
                  )}
                </div>
                <div className="row-actions">
                  {item.source !== "none" && (
                    <PageAction
                      label={test + " · " + item.id}
                      icon={<IconPulse />}
                      disabled={blocked}
                      onClick={() =>
                        void perform(
                          async () =>
                            item.id +
                            " · " +
                            ((await testConfig(api, config, item))
                              ? copy("连接成功", "Connected")
                              : copy("连接失败", "Connection failed")),
                          false
                        )
                      }
                    />
                  )}
                  {editable && storage && config.defaultId !== item.id && (
                    <PageAction
                      label={titles.default + " · " + item.id}
                      icon={<IconStar />}
                      disabled={blocked}
                      onClick={() => edit(item, "default")}
                    />
                  )}
                  {editable && (
                    <PageAction
                      label={t("Edit") + " · " + item.id}
                      icon={<IconEdit />}
                      disabled={blocked}
                      onClick={() => edit(item)}
                    />
                  )}
                  {editable && item.source === "config" && (
                    <PageAction
                      label={t("Delete") + " · " + item.id}
                      icon={<IconDelete />}
                      disabled={blocked}
                      onClick={() => edit(item, "delete")}
                    />
                  )}
                </div>
              </article>
            );
          })
        )}
      </Card>
      {draft && editing && (
        <Modal
          visible
          maskClosable={false}
          width="min(510px,94vw)"
          title={
            <span className="machine-name">
              {draft.create ? add : titles[draft.action] + " · " + editing.id}
            </span>
          }
          onCancel={() => {
            if (!busy) close();
          }}
          okText={titles[draft.action]}
          okType={draft.action === "delete" ? "danger" : "primary"}
          cancelText={t("Cancel")}
          confirmLoading={busy}
          okButtonProps={{ disabled: blocked || !valid }}
          onOk={() => void save()}
        >
          <div className="machine-detail">
            {draft.action === "save" ? (
              <>
                {draft.create && (
                  <>
                    <label>
                      {copy("存储标识", "Storage ID")}
                      <Input
                        aria-label={copy("存储标识", "Storage ID")}
                        disabled={blocked}
                        value={editing.id}
                        onChange={(id) => update({ id })}
                      />
                    </label>
                    <Select
                      disabled={blocked}
                      aria-label={copy("存储类型", "Storage type")}
                      optionList={Object.keys(storageFields).map((value) => ({
                        label: value,
                        value,
                      }))}
                      value={editing.type}
                      onChange={(type) => {
                        if (
                          typeof type === "string" &&
                          Object.hasOwn(storageFields, type)
                        ) {
                          update({
                            ...blank,
                            id: editing.id,
                            type,
                            fields: storageFields[type]!,
                          });
                          fill({});
                        }
                      }}
                    />
                  </>
                )}
                {editing.type === "local" ? (
                  <>
                    <p>
                      {copy(
                        "每行填写一个绝对路径。保存后，文件工具将能够访问这些目录。不要授权整个主机或凭据目录。",
                        "One absolute path per line. Saving grants file tools access to these roots. Keep system and credential directories private."
                      )}
                    </p>
                    <TextArea
                      rows={3}
                      aria-label={copy("根目录", "Roots")}
                      value={values.roots ?? editing.roots.join("\n")}
                      disabled={blocked}
                      onChange={(roots) => {
                        fill({ ...values, roots });
                        update({
                          roots: roots
                            .split("\n")
                            .map((row) => row.trim())
                            .filter(Boolean),
                        });
                      }}
                    />
                  </>
                ) : (
                  <>
                    <label>
                      {label}
                      <Input
                        aria-label={label}
                        placeholder="https://"
                        disabled={blocked}
                        value={editing.address}
                        onChange={(address) => update({ address })}
                      />
                    </label>
                    {editing.fields.map((key) => (
                      <label key={key}>
                        {labels[key]}{" "}
                        {editing.stored.includes(key) && (
                          <Tag>{copy("已设置", "Set")}</Tag>
                        )}
                        <Input
                          aria-label={labels[key]}
                          disabled={blocked}
                          mode={secretField(key) ? "password" : undefined}
                          autoComplete={
                            secretField(key) ? "new-password" : "off"
                          }
                          value={
                            values[key] ??
                            (key === "username" || key === "tokenId"
                              ? editing[key]
                              : "")
                          }
                          onChange={(value) =>
                            fill({ ...values, [key]: value })
                          }
                        />
                      </label>
                    ))}
                    <small>
                      {copy(
                        "服务地址不含凭据、查询或片段。留空保留原密钥，修改地址需重新输入。仅在可信网络使用 HTTP。",
                        "Omit credentials, queries and fragments from the URL. Leave secrets blank to retain them. Re-enter them for a changed address. Use HTTP only on trusted networks."
                      )}
                    </small>
                  </>
                )}
                <p>
                  {editing.needsRestart
                    ? copy("重启 Core 后生效。", "Restart Core to apply.")
                    : copy(
                        "保存后可能影响正在使用的服务。",
                        "Saving may affect active services."
                      )}
                </p>
              </>
            ) : (
              <p>
                {draft.action === "delete"
                  ? copy(
                      "将移除该连接配置，环境变量可能重新生效。不会删除远端数据。",
                      "Remove this connection configuration. Environment settings may take effect again. Remote data stays intact."
                    )
                  : copy(
                      "此后的默认文件操作将使用该存储。",
                      "Subsequent default file operations will use this storage."
                    )}
              </p>
            )}
            {error && (
              <Banner
                type="warning"
                description={copy(
                  "保存未确认，请关闭窗口并刷新核对。",
                  "Save unconfirmed. Close and refresh to check."
                )}
              />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
