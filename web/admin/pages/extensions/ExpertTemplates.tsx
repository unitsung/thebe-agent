import { useState } from "react";
import { Button, Select, SideSheet, Spin, Tag } from "@douyinfe/semi-ui-19";
import { IconEyeOpened, IconPlus } from "@douyinfe/semi-icons";
import { CardList, Remote, useRemote } from "../../shared/CardList.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import { pathName } from "../../shared/types.ts";
import type { AdminAction, AdminApi, Skill } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { ExtensionIcon } from "./ExtensionDetails.tsx";

type Template = {
  id: string;
  slug: string;
  label: string;
  description: string;
  scene: string;
  sceneLabel: string;
  systemPrompt?: string;
};

export const templateName = (slug: string) =>
  slug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 64);

/** An expert is instructions, so adding one writes it as a skill. */
export function expertSkill(template: Template, prompt: string) {
  const line = (value: string) =>
    JSON.stringify(
      value
        .replace(/["\\\s]+/g, " ")
        .trim()
        .slice(0, 300)
    );
  return [
    "---",
    "name: " + templateName(template.slug),
    "description: " + line(template.label + "：" + template.description),
    "thebe-title: " + line(template.label),
    "thebe-kind: expert",
    "---",
    "",
    prompt.trim(),
    "",
  ].join("\n");
}

export function ExpertTemplates({
  query,
  skills,
  apiCall,
  action,
  busy,
}: {
  query: string;
  skills: Skill[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { copy } = useTaskLabels();
  const locale = copy("zh", "en");
  const [catalog, setCatalog] = useState("market");
  const [scene, setScene] = useState("");
  const [open, show] = useState<Template>();
  const params = `?source=${catalog}&locale=${locale}`;
  const list = useRemote(params, async () => {
    const data = await apiCall("/v1/subagents/library" + params);
    if (data.degraded || !Array.isArray(data.items)) {
      throw new Error(String(data.error ?? "Unavailable"));
    }
    return {
      items: data.items as Template[],
      scenes: data.scenes as { id: string; label: string; count: number }[],
    };
  });
  const detail = useRemote(
    open ? catalog + ":" + open.id : "",
    async () =>
      (await apiCall(
        "/v1/subagents/library/detail" + params + "&id=" + pathName(open!.id)
      )) as unknown as Template
  );
  const added = new Set(skills.map((skill) => skill.name));
  const needle = query.toLocaleLowerCase();

  async function add(template: Template) {
    const ok = await action(
      () =>
        apiCall("/v1/skills", "POST", {
          content: expertSkill(template, detail.data!.systemPrompt!),
        }),
      copy("已添加到我的技能", "Added to my skills")
    );
    if (ok) show(undefined);
  }

  return (
    <>
      <div className="toolbar-controls library-filters">
        <Select
          value={catalog}
          aria-label={copy("模板来源", "Catalog")}
          onChange={(value) => {
            setCatalog(String(value));
            setScene("");
          }}
          optionList={[
            { value: "market", label: "Octop Market" },
            { value: "library", label: copy("角色库", "Role library") },
          ]}
        />
        <Select
          value={scene}
          aria-label={copy("分类", "Category")}
          onChange={(value) => setScene(String(value))}
          optionList={[
            { value: "", label: copy("全部分类", "All categories") },
            ...(list.data?.scenes ?? []).map((row) => ({
              value: row.id,
              label: `${row.label}（${row.count}）`,
            })),
          ]}
        />
      </div>
      <Remote
        source={list}
        title={copy("暂时连不上模板库", "Cannot reach the template catalog")}
      >
        {({ items }) => (
          <CardList
            key={catalog + scene + needle}
            rows={items.filter(
              (row) =>
                (!scene || row.scene === scene) &&
                (row.label + " " + row.slug + " " + row.description)
                  .toLocaleLowerCase()
                  .includes(needle)
            )}
            empty={copy("没有匹配的模板", "No matching templates")}
            render={(row) => (
              <EntityCard
                key={row.id}
                icon={<ExtensionIcon name={row.slug} />}
                title={row.label}
                subtitle={row.sceneLabel}
                description={row.description}
                onOpen={() => show(row)}
                actions={
                  added.has(templateName(row.slug)) ? (
                    <Tag color="green">{copy("已添加", "Added")}</Tag>
                  ) : (
                    <Button
                      size="small"
                      icon={<IconEyeOpened />}
                      onClick={() => show(row)}
                    >
                      {copy("查看并添加", "Review")}
                    </Button>
                  )
                }
              />
            )}
          />
        )}
      </Remote>
      {open && (
        <SideSheet
          title={open.label}
          width="min(620px,100vw)"
          visible
          onCancel={() => show(undefined)}
          footer={
            <Button
              theme="solid"
              icon={<IconPlus />}
              disabled={
                busy ||
                !detail.data?.systemPrompt ||
                added.has(templateName(open.slug))
              }
              onClick={() => void add(open)}
            >
              {added.has(templateName(open.slug))
                ? copy("已添加", "Added")
                : copy("添加为技能", "Add as skill")}
            </Button>
          }
        >
          <div className="extension-details">
            <p>{open.description}</p>
            {detail.error ? (
              <p role="alert">{detail.error}</p>
            ) : detail.data ? (
              <pre>{detail.data.systemPrompt}</pre>
            ) : (
              <Spin />
            )}
          </div>
        </SideSheet>
      )}
    </>
  );
}
