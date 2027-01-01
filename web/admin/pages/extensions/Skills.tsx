import "./directory.css";
import { useCompactTable } from "../../shared/useCompactTable.ts";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { errorMessage } from "../../shared/api.ts";
import { ExtensionDirectory } from "./ExtensionDirectory.tsx";
import { availableTemplates } from "./skill-templates.ts";
import { useMemo, useRef, useState } from "react";
import {
  Banner,
  SideSheet,
  Button,
  Empty,
  Space,
  Input,
  Modal,
  Table,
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
  IconGlobe,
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
}: {
  skills: Skill[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t } = useAdminLocale();
  const [editing, setEditing] = useState<
    { mode: "edit"; name: string } | { mode: "import" } | null
  >(null);
  const sequence = useRef(0);
  const [opening, setOpening] = useState("");
  const [formError, setFormError] = useState("");
  const [content, setContent] = useState("");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<Skill>();
  const [directory, showDirectory] = useState(false);
  const [loadError, setLoadError] = useState("");
  const visibleSkills = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return skills.filter(
      (skill) =>
        !normalized ||
        skill.name.toLocaleLowerCase().includes(normalized) ||
        skill.description.toLocaleLowerCase().includes(normalized)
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

  const compact = useCompactTable(820);
  const [summary, status, meta, actions] = [
    {
      title: t("Skill"),
      dataIndex: "name",
      render: (_value: unknown, skill: Skill) => (
        <div className="extension-summary">
          <ExtensionIcon name={skill.name} />
          <div>
            <Button
              className="extension-name"
              theme="borderless"
              size="small"
              htmlType="button"
              onClick={() => setDetail(skill)}
            >
              {skill.name}
            </Button>
            <span className="row-secondary">{skill.description}</span>
          </div>
        </div>
      ),
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>{t("Scope")}</span>,
      width: 110,
      dataIndex: "scope",
      render: (_value: unknown, skill: Skill) => (
        <span style={{ whiteSpace: "nowrap" }}>{t(skill.scope)}</span>
      ),
    },
    {
      title: t("State"),
      width: 105,
      dataIndex: "enabled",
      render: (_value: unknown, skill: Skill) => (
        <Tag color={skill.enabled ? "green" : "grey"}>
          {skill.enabled ? t("Enabled") : t("Disabled")}
        </Tag>
      ),
    },
    {
      title: t("Actions"),
      dataIndex: "name",
      width: 174,
      render: (_value: unknown, skill: Skill) => (
        <div className="row-actions">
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
        </div>
      ),
    },
  ] as const;

  return (
    <>
      {detail && (
        <ExtensionDetails
          item={{
            label: detail.name,
            description: detail.description,
            skill: detail.name,
            state: detail.enabled ? "Enabled" : "Disabled",
            tags: [t(detail.scope)],
          }}
          api={apiCall}
          close={() => setDetail(undefined)}
        />
      )}
      <div className="toolbar">
        <div>
          <p>
            {t(
              "Built in skills are read only. Only editable skills can be changed or removed."
            )}
          </p>
          <span>
            {t("Total")}: {visibleSkills.length}
          </span>
        </div>
        <div className="toolbar-controls">
          <Input
            prefix={<IconSearch aria-hidden="true" />}
            showClear
            value={search}
            placeholder={t("Search skills")}
            onChange={setSearch}
            aria-label={t("Search skills")}
          />
          <PageActions>
            {templates.length > 0 && (
              <PageAction
                label={t("Thebe skill templates")}
                icon={<IconTemplate />}
                onClick={() => setTemplates(true)}
              />
            )}
            <PageAction
              label="skills.sh"
              icon={<IconGlobe />}
              onClick={() => showDirectory(true)}
            />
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
        </div>
      </div>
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
      {directory && (
        <SideSheet
          title="skills.sh"
          width="min(520px,100vw)"
          visible
          onCancel={() => showDirectory(false)}
        >
          <ExtensionDirectory
            panel="Skills"
            installedSkills={skills.map((s) => s.name)}
            apiCall={apiCall}
            disabled={busy}
            action={action}
          />
        </SideSheet>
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
      <div className="table-wrap">
        <Table
          key={search}
          className="skills-table"
          showHeader={!compact && visibleSkills.length > 0}
          scroll={
            !compact && visibleSkills.length
              ? { x: "max(100%, 680px)" }
              : undefined
          }
          rowKey="name"
          columns={
            compact
              ? [
                  {
                    dataIndex: "name",
                    render: (_: unknown, skill: Skill) => (
                      <div className="compact-directory-entry">
                        <div>{summary.render(null, skill)}</div>
                        <div className="row-actions">
                          {status.render(null, skill)}
                          {meta.render(null, skill)}
                          {actions.render(null, skill)}
                        </div>
                      </div>
                    ),
                  },
                ]
              : [summary, status, meta, actions]
          }
          dataSource={visibleSkills}
          loading={busy}
          pagination={
            visibleSkills.length > 6
              ? { pageSize: 6, showTotal: !compact }
              : false
          }
          empty={
            <Empty
              description={
                skills.length ? t("No matching items") : t("No skills found.")
              }
            />
          }
        />
      </div>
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
    </>
  );
}
