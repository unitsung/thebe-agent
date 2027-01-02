import "./directory.css";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { errorMessage } from "../../shared/api.ts";
import { CardList } from "../../shared/CardList.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import { LineTabs } from "../../shared/LineTabs.tsx";
import { useTaskLabels } from "../tasks/labels.ts";
import { availableTemplates } from "./skill-templates.ts";
import { SkillLibrary } from "./SkillLibrary.tsx";
import { ExpertTemplates } from "./ExpertTemplates.tsx";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Banner,
  Button,
  Space,
  Input,
  Modal,
  Tag,
  Form,
} from "@douyinfe/semi-ui-19";
import {
  IconSave,
  IconTemplate,
  IconPlus,
  IconSearch,
  IconPlay,
  IconPause,
  IconEdit,
  IconDelete,
} from "@douyinfe/semi-icons";
import type { AdminAction, AdminApi, Skill } from "../../shared/types.ts";
import { pathName } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { ExtensionDetails, ExtensionIcon } from "./ExtensionDetails.tsx";

export function Skills({
  skills,
  apiCall,
  action,
  busy,
  subagents,
}: {
  skills: Skill[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  /** The delegated-worker profiles and runs, shown as the last tab. */
  subagents: ReactNode;
}) {
  const { t } = useAdminLocale();
  const { copy } = useTaskLabels();
  const [tab, setTab] = useState("mine");
  const [searched, setSearched] = useState("");
  const [editing, setEditing] = useState<
    { mode: "edit"; name: string } | { mode: "import" } | null
  >(null);
  const sequence = useRef(0);
  const [opening, setOpening] = useState("");
  const [formError, setFormError] = useState("");
  const [content, setContent] = useState("");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<Skill>();
  const [loadError, setLoadError] = useState("");
  const visibleSkills = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return skills.filter(
      (skill) =>
        !normalized ||
        skill.name.toLocaleLowerCase().includes(normalized) ||
        skill.description.toLocaleLowerCase().includes(normalized) ||
        skill.title?.toLocaleLowerCase().includes(normalized)
    );
  }, [search, skills]);

  const [showTemplates, setTemplates] = useState(false);
  const templates = availableTemplates(skills);
  function startImport(source: string) {
    sequence.current++;
    setOpening("");
    setFormError("");
    setLoadError("");
    setEditing({ mode: "import" });
    setContent(source);
  }

  async function open(skill: Skill) {
    if (busy) return;
    const request = ++sequence.current;
    setOpening(skill.name);
    setLoadError("");
    setFormError("");
    try {
      const result = await apiCall(
        `/v1/skills/${pathName(skill.name)}/content`
      );
      if (request !== sequence.current) return;
      setEditing({ mode: "edit", name: skill.name });
      setContent(String(result.content ?? ""));
    } catch (error) {
      if (request !== sequence.current) return;
      setLoadError(
        error instanceof Error
          ? error.message
          : t("Could not load skill content")
      );
    } finally {
      if (request === sequence.current) setOpening("");
    }
  }

  async function save({ content }: { content: string }) {
    if (!editing || busy) return;
    setFormError("");
    const saved = await action(
      async () => {
        try {
          return await (editing.mode === "import"
            ? apiCall("/v1/skills", "POST", { content })
            : apiCall(
                "/v1/skills/" + pathName(editing.name) + "/content",
                "PUT",
                { content }
              ));
        } catch (error) {
          setFormError(errorMessage(error));
          throw error;
        }
      },
      editing.mode === "import" ? t("Skill imported") : t("Skill saved")
    );
    if (saved) setEditing(null);
  }

  const card = (skill: Skill) => (
    <EntityCard
      key={skill.name}
      icon={
        <ExtensionIcon
          name={skill.kind === "expert" ? "expert" : skill.name}
          source={skill.sourceUrl}
        />
      }
      title={skill.title ?? skill.name}
      subtitle={skill.title ? skill.name : t(skill.scope)}
      description={skill.description}
      onOpen={() => setDetail(skill)}
      tags={
        <>
          <Tag color={skill.enabled ? "green" : "grey"}>
            {skill.enabled ? t("Enabled") : t("Disabled")}
          </Tag>
          {skill.title && <Tag>{t(skill.scope)}</Tag>}
          {skill.kind === "expert" && (
            <Tag color="violet">{copy("专家", "Expert")}</Tag>
          )}
        </>
      }
      actions={
        <>
          <Button
            disabled={busy}
            size="small"
            icon={skill.enabled ? <IconPause /> : <IconPlay />}
            theme={skill.enabled ? "light" : "solid"}
            type={skill.enabled ? "tertiary" : "primary"}
            onClick={() =>
              void action(
                () =>
                  apiCall(`/v1/skills/${pathName(skill.name)}`, "PATCH", {
                    enabled: !skill.enabled,
                  }),
                skill.enabled ? t("Skill disabled") : t("Skill enabled")
              )
            }
            aria-label={skill.enabled ? t("Disable") : t("Enable")}
            title={skill.enabled ? t("Disable") : t("Enable")}
          />
          <Button
            size="small"
            theme="borderless"
            disabled={busy || !skill.editable}
            icon={<IconEdit />}
            aria-label={t("Edit")}
            title={t("Edit")}
            loading={opening === skill.name}
            onClick={() => void open(skill)}
          />
          <Button
            size="small"
            theme="borderless"
            type="danger"
            icon={<IconDelete />}
            aria-label={t("Remove")}
            title={t("Remove")}
            disabled={busy || !skill.editable}
            onClick={() =>
              Modal.confirm({
                title: t("Remove skill?"),
                content: skill.name,
                okText: t("Remove"),
                cancelText: t("Cancel"),
                okType: "danger",
                onOk: () =>
                  action(
                    () =>
                      apiCall(`/v1/skills/${pathName(skill.name)}`, "DELETE"),
                    t("Skill removed")
                  ),
              })
            }
          />
        </>
      }
    />
  );

  const board =
    tab === "recommended" ||
    tab === "popular" ||
    tab === "weekly" ||
    tab === "new"
      ? tab
      : undefined;

  return (
    <div className="library-page">
      {detail && (
        <ExtensionDetails
          item={{
            label: detail.title ?? detail.name,
            description: detail.description,
            skill: detail.name,
            source: detail.sourceUrl,
            state: detail.enabled ? "Enabled" : "Disabled",
            tags: [t(detail.scope)],
          }}
          api={apiCall}
          close={() => setDetail(undefined)}
        />
      )}
      <LineTabs
        activeKey={tab}
        onChange={(key) => {
          setTab(key);
          setSearch("");
          setSearched("");
        }}
        tabList={[
          {
            itemKey: "mine",
            tab: copy("我的技能", "My skills") + " · " + skills.length,
          },
          { itemKey: "recommended", tab: copy("推荐", "Recommended") },
          { itemKey: "popular", tab: copy("热门", "Popular") },
          { itemKey: "weekly", tab: copy("本周热门", "This week") },
          { itemKey: "new", tab: copy("新上榜", "New") },
          { itemKey: "experts", tab: copy("专家模板", "Experts") },
          { itemKey: "subagents", tab: copy("子代理", "Subagents") },
        ]}
      />
      {tab === "mine" && (
        <PageActions>
          {templates.length > 0 && (
            <PageAction
              label={t("Thebe skill templates")}
              icon={<IconTemplate />}
              onClick={() => setTemplates(true)}
            />
          )}
          <PageAction
            label={t("Import skill")}
            disabled={busy}
            onClick={() =>
              startImport(
                "---\nname: new-skill\ndescription: Describe this skill\n---\n\nInstructions go here.\n"
              )
            }
            icon={<IconPlus />}
          />
        </PageActions>
      )}
      {tab !== "subagents" && (
        <Input
          className="library-search"
          prefix={<IconSearch aria-hidden="true" />}
          showClear
          value={search}
          aria-label={t("Search skills")}
          placeholder={
            board
              ? copy(
                  "搜索 skills.sh，回车确认",
                  "Search skills.sh, press Enter"
                )
              : t("Search skills")
          }
          onChange={(value) => {
            setSearch(value);
            if (!value) setSearched("");
          }}
          onEnterPress={() => setSearched(search.trim())}
        />
      )}
      {templates.length > 0 && (
        <Modal
          width="min(480px,94vw)"
          visible={showTemplates}
          title={t("Thebe skill templates")}
          footer={null}
          onCancel={() => setTemplates(false)}
        >
          <p>
            {t(
              "Review and save a template, then enable the skill. Services and permissions are configured separately."
            )}
          </p>
          <div className="row-actions">
            {templates.map((template) => (
              <Button
                key={template.name}
                disabled={busy}
                onClick={() => {
                  setTemplates(false);
                  startImport(template.content);
                }}
              >
                {t(template.label)}
              </Button>
            ))}
          </div>
        </Modal>
      )}
      {loadError && (
        <Banner
          fullMode={false}
          type="danger"
          title={t("Unable to open skill")}
          description={loadError}
          onClose={() => setLoadError("")}
        />
      )}
      {tab === "mine" && (
        <CardList
          key={search}
          rows={visibleSkills}
          render={card}
          empty={skills.length ? t("No matching items") : t("No skills found.")}
        />
      )}
      {board && (
        <SkillLibrary
          board={board}
          query={searched}
          skills={skills}
          apiCall={apiCall}
          action={action}
          busy={busy}
        />
      )}
      {tab === "experts" && (
        <ExpertTemplates
          query={search.trim()}
          skills={skills}
          apiCall={apiCall}
          action={action}
          busy={busy}
        />
      )}
      {tab === "subagents" && subagents}
      <Modal
        centered
        visible={Boolean(editing)}
        title={
          editing?.mode === "import"
            ? t("Import SKILL.md")
            : `${t("Edit")}: ${editing?.name ?? ""}`
        }
        onCancel={() => {
          if (!busy) setEditing(null);
        }}
        footer={
          <Space>
            <Button
              disabled={busy}
              type="tertiary"
              onClick={() => setEditing(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              icon={<IconSave />}
              disabled={busy}
              loading={busy}
              form="skill-editor"
              htmlType="submit"
              theme="solid"
            >
              {t("Save skill")}
            </Button>
          </Space>
        }
        width="min(760px, 96vw)"
      >
        {editing && (
          <Form<{ content: string }>
            id="skill-editor"
            className="skill-form"
            disabled={busy}
            trigger="blur"
            onSubmit={save}
          >
            <Form.TextArea
              field="content"
              label={t("Skill content")}
              initValue={content}
              rows={16}
              validate={(v: string) =>
                !v?.trim()
                  ? t("Required field")
                  : new TextEncoder().encode(v).length > 1048576
                    ? t("Skill content exceeds 1 MiB.")
                    : ""
              }
            />
            {formError && <Banner type="danger" description={formError} />}
          </Form>
        )}
      </Modal>
    </div>
  );
}
