import { useEffect, useState } from "react";
import { Banner, Modal, Radio, RadioGroup, Select } from "@douyinfe/semi-ui-19";
import type { AdminApi } from "../../../shared/types.ts";
import { useAdminLocale } from "../../../shared/locale.tsx";
import { resources, references, type Resource } from "./references.ts";

export function ReferencePicker({
  api,
  close,
  choose,
}: {
  api: AdminApi;
  close: () => void;
  choose: (kind: Resource, id: string) => void;
}) {
  const zh = useAdminLocale().language === "zh-CN";
  const [kind, setKind] = useState<Resource>("ticket");
  const [id, select] = useState("");
  const [rows, load] = useState<Awaited<ReturnType<typeof references>>>();
  const [failed, error] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void references(api, kind, signal).then(
      (items) => {
        if (!signal.aborted) load(items);
      },
      () => {
        if (!signal.aborted) error(true);
      }
    );
    return () => controller.abort();
  }, [api, kind]);
  const labels = zh
    ? ["工单", "专家", "定时任务"]
    : ["Tickets", "Experts", "Schedules"];
  const selected = rows?.some((r) => r.id === id);
  return (
    <Modal
      width="min(490px,94vw)"
      visible
      title={zh ? "引用资源" : "Reference a resource"}
      onCancel={close}
      okText={zh ? "插入草稿" : "Insert into draft"}
      cancelText={zh ? "取消" : "Cancel"}
      okButtonProps={{ disabled: !selected }}
      onOk={() => {
        if (selected) choose(kind, id);
      }}
    >
      <RadioGroup
        type="button"
        value={kind}
        onChange={(e) => {
          const next = resources.find((k) => k === e.target.value);
          if (next && next !== kind) {
            load(undefined);
            select("");
            error(false);
            setKind(next);
          }
        }}
      >
        {resources.map((k, i) => (
          <Radio key={k} value={k}>
            {labels[i]}
          </Radio>
        ))}
      </RadioGroup>
      <p>
        {zh
          ? "只插入类型和 ID。发送后服务商会收到这段文字，访问资源仍受权限限制。"
          : "Only the type and ID are added to the text sent to your provider. Access checks still apply."}
      </p>
      {failed ? (
        <Banner
          type="warning"
          description={
            zh
              ? "无法读取资源，请稍后重试。"
              : "Unable to load resources. Try again later."
          }
        />
      ) : (
        <Select
          aria-label={zh ? "搜索名称或 ID" : "Search by name or ID"}
          style={{ width: "100%" }}
          key={kind}
          loading={!rows}
          filter
          searchPosition="dropdown"
          value={id || undefined}
          placeholder={zh ? "搜索名称或 ID" : "Search by name or ID"}
          optionList={
            rows?.map((row) => ({
              value: row.id,
              label:
                kind === "expert"
                  ? row.id + " · " + row.title
                  : row.title + " · " + row.id,
            })) ?? []
          }
          onChange={(v) => select(String(v))}
        />
      )}
    </Modal>
  );
}
