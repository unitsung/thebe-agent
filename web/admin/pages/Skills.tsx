import { useMemo, useState } from "react";
import { Banner, Button, Input, Modal, Table, Tag } from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type { AdminAction, AdminApi, Skill } from "../shared/types.ts";
import { pathName } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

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
  const [editing, setEditing] = useState("");
  const [content, setContent] = useState("");
  const [search, setSearch] = useState("");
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

  async function open(skill: Skill) {
    setLoadError("");
    try {
      const result = await apiCall(
        `/v1/skills/${pathName(skill.name)}/content`
      );
      setEditing(skill.name);
      setContent(String(result.content ?? ""));
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : t("Could not load skill content")
      );
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const saved = await action(
      () =>
        editing === "__new__"
          ? apiCall("/v1/skills", "POST", { content })
          : apiCall(`/v1/skills/${pathName(editing)}/content`, "PUT", {
              content,
            }),
      editing === "__new__" ? t("Skill imported") : t("Skill saved")
    );
    if (saved) setEditing("");
  }

  const columns = [
    {
      title: t("Skill"),
      dataIndex: "name",
      render: (_value: unknown, skill: Skill) => (
        <>
          <span className="row-primary">{skill.name}</span>
          <span className="row-secondary">{skill.description}</span>
        </>
      ),
    },
    {
      title: t("Scope"),
      dataIndex: "scope",
      render: (_value: unknown, skill: Skill) => t(skill.scope),
    },
    {
      title: t("State"),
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
      width: 230,
      render: (_value: unknown, skill: Skill) => (
        <div className="row-actions">
          <Button
            size="small"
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
          >
            {skill.enabled ? t("Disable") : t("Enable")}
          </Button>
          <Button
            size="small"
            theme="borderless"
            disabled={!skill.editable}
            onClick={() => void open(skill)}
          >
            {t("Edit")}
          </Button>
          <Button
            size="small"
            theme="borderless"
            type="danger"
            disabled={!skill.editable}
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
          >
            {t("Remove")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="toolbar">
        <div>
          <p>
            {t(
              "Built in skills are read only. Only editable skills can be changed or removed."
            )}
          </p>
          <span className="toolbar-count">
            {t("Total")}: {visibleSkills.length}
          </span>
        </div>
        <div className="toolbar-controls">
          <Input
            prefix={<IconSearch />}
            showClear
            value={search}
            placeholder={`${t("Search")} ${t("Skills").toLocaleLowerCase()}`}
            onChange={setSearch}
            aria-label={t("Search skills")}
          />
          <Button
            type="primary"
            theme="solid"
            onClick={() => {
              setEditing("__new__");
              setContent(
                "---\nname: new-skill\ndescription: Describe this skill\n---\n\nInstructions go here.\n"
              );
            }}
          >
            + {t("Import skill")}
          </Button>
        </div>
      </div>
      {loadError && (
        <Banner
          className="page-banner"
          fullMode={false}
          type="danger"
          title={t("Unable to open skill")}
          description={loadError}
          onClose={() => setLoadError("")}
        />
      )}
      <div className="table-wrap">
        <Table
          rowKey="name"
          columns={columns}
          dataSource={visibleSkills}
          loading={busy}
          pagination={{ pageSize: 10 }}
          empty={
            <p className="empty">
              {skills.length ? t("No matching items") : t("No skills found.")}
            </p>
          }
        />
      </div>
      <Modal
        visible={Boolean(editing)}
        title={
          editing === "__new__"
            ? t("Import SKILL.md")
            : `${t("Edit")}: ${editing}`
        }
        onCancel={() => setEditing("")}
        footer={null}
        width={760}
      >
        <form className="skill-form" onSubmit={(event) => void save(event)}>
          <p className="card-description">
            {t("Edit skill instructions and metadata.")}
          </p>
          <textarea
            className="code"
            aria-label={t("Skill content")}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            rows={16}
            required
          />
          <div className="dialog-actions">
            <Button theme="borderless" onClick={() => setEditing("")}>
              {t("Cancel")}
            </Button>
            <Button
              type="primary"
              theme="solid"
              htmlType="submit"
              loading={busy}
            >
              {t("Save skill")}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
