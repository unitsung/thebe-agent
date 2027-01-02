import { useState } from "react";
import {
  Button,
  Card,
  Input,
  Space,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconPlus, IconSearch } from "@douyinfe/semi-icons";
import { useTaskLabels } from "../tasks/labels.ts";
import { field, string } from "../tasks/catalog.ts";
import type { ConnectionProps } from "./Connections.tsx";
import { addServices, type Config } from "./config.ts";
import { failure } from "./errors.ts";
import { ExtensionIcon } from "../extensions/ExtensionDetails.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import { serviceName } from "./names.ts";

type Found = { service: string; url: string };

/** Finds services on the private network and adds their addresses. */
export function Discovery({
  api,
  config,
  busy,
  paused,
  perform,
}: Omit<ConnectionProps, "filter"> & { config?: Config }) {
  const { copy } = useTaskLabels();
  const [host, setHost] = useState("");
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<Found[]>();
  const [problem, fail] = useState("");
  async function scan() {
    setScanning(true);
    fail("");
    try {
      const data = await api("/v1/settings/integrations/discover", "POST", {
        host: host.trim(),
      });
      setFound(
        (Array.isArray(data.found) ? data.found : []).map((raw) => ({
          service: string(field(raw).service),
          url: string(field(raw).url),
        }))
      );
    } catch (error) {
      fail(failure(error, copy));
    } finally {
      setScanning(false);
    }
  }
  const state = (item: Found) =>
    config?.items.find((row) => row.id === item.service);
  const addable = (found ?? []).filter(
    (item) => state(item)?.source === "none"
  );
  const blocked = busy || paused || !config?.writable;
  const add = (items: Found[]) =>
    void perform(async () => {
      const restart = await addServices(api, config!, items);
      const added = [...new Set(items.map((item) => item.service))]
        .map(serviceName)
        .join("、");
      return (
        copy("已添加 ", "Added ") +
        added +
        copy(
          "。需要账号或密钥的服务，请在下方点编辑补上。",
          ". Edit a service below to add its account or key."
        ) +
        (restart ? copy(" 重启 Core 后生效。", " Restart Core to apply.") : "")
      );
    });
  return (
    <Card
      title={copy("扫描本地服务", "Scan local services")}
      headerExtraContent={
        addable.length > 1 && (
          <Button
            icon={<IconPlus />}
            disabled={blocked}
            onClick={() => add(addable)}
          >
            {copy("全部添加", "Add all")}
          </Button>
        )
      }
    >
      <Space wrap>
        <Button
          theme="solid"
          icon={<IconSearch />}
          loading={scanning}
          disabled={paused || scanning}
          onClick={() => void scan()}
        >
          {copy("开始扫描", "Scan")}
        </Button>
        <Input
          className="connection-host"
          value={host}
          onChange={setHost}
          aria-label={copy("指定主机 IP", "Host IP")}
          placeholder={copy("指定主机 IP（可选）", "Host IP (optional)")}
        />
      </Space>
      <Typography.Text type="tertiary" className="connection-hint">
        {copy(
          "查找本机和所在局域网里的媒体服务（改过端口也能找到），约需 1 分钟。扫描不发送任何账号密码。",
          "Looks for media services on this machine and its local network, including remapped ports. Takes about a minute. No credentials are sent."
        )}
      </Typography.Text>
      {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
      {found && !found.length && (
        <Typography.Paragraph>
          {copy(
            "没有找到服务。请确认服务已启动，或填写它所在主机的 IP 再扫描。",
            "Nothing found. Check the service is running, or enter its host IP."
          )}
        </Typography.Paragraph>
      )}
      {Boolean(found?.length) && (
        <div className="entity-grid connection-found">
          {found!.map((item) => {
            const current = state(item);
            return (
              <EntityCard
                key={item.service + item.url}
                icon={
                  <ExtensionIcon name={item.service} brand={item.service} />
                }
                title={serviceName(item.service)}
                subtitle={item.url}
                tags={
                  current && current.source !== "none" ? (
                    <Tag color="green">{copy("已配置", "Configured")}</Tag>
                  ) : (
                    <Tag color="blue">{copy("新发现", "Found")}</Tag>
                  )
                }
                actions={
                  current?.source === "none" && (
                    <Button
                      icon={<IconPlus />}
                      disabled={blocked}
                      onClick={() => add([item])}
                    >
                      {copy("一键添加", "Add")}
                    </Button>
                  )
                }
              />
            );
          })}
        </div>
      )}
    </Card>
  );
}
