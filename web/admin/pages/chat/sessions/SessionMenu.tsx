import { useEffect, useRef, useState } from "react";
import { Banner, Button, Dropdown, Input, Modal } from "@douyinfe/semi-ui-19";
import {
  IconArchive,
  IconBranch,
  IconDelete,
  IconEdit,
  IconFolderOpen,
  IconMore,
  IconPin,
  IconPinOff,
} from "@douyinfe/semi-icons";
import { AdminApiError } from "../../../shared/api.ts";
import { useAdminLocale } from "../../../shared/locale.tsx";
import type { AdminApi } from "../../../shared/types.ts";
import { mainId, type ChatRow } from "./core.ts";
import {
  manageChat,
  validTitle,
  type ChatAction,
  type SessionBook,
} from "./management.ts";

type Dialog = {
  kind: "title" | "delete" | "discard";
  id: string;
  name: string;
};

// Adapted from the Web Next thread list. The main session can only be forked.
export function useSessionMenu(
  api: AdminApi,
  token: string,
  book: SessionBook,
  choose: (id: string) => void
) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const [dialog, setDialog] = useState<Dialog>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [book, token]);
  const rename = zh ? "重命名" : "Rename";
  const deleting = dialog?.kind !== "title";
  const saving = !!dialog && book.chats.get(dialog.id)?.managing;
  const invalid = !deleting && !validTitle(name);
  function show(next: Dialog) {
    setError("");
    setDialog(next);
    setName(next.name);
  }
  async function run(id: string, action: ChatAction) {
    if (active.current) return;
    const selected = book.selected;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const child = await manageChat(
        api,
        token,
        book,
        id,
        action,
        controller.signal
      );
      if (controller.signal.aborted) return;
      setDialog(undefined);
      if (child && book.selected === selected) {
        book.query = "";
        choose(child);
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof Error && e.message === "Session busy")
        setError(
          zh
            ? "会话正在运行，请结束后重试。"
            : "This chat is busy. Try again when it finishes."
        );
      else if (e instanceof AdminApiError && e.status === 409)
        setError(
          zh
            ? "当前会话状态不允许此操作。请刷新后检查会话是否为空或仍在运行。"
            : "This action is unavailable. Refresh and check whether the chat is empty or running."
        );
      else
        setError(
          zh
            ? "未能确认操作结果。请刷新会话列表核对。"
            : "Could not confirm the change. Refresh the list to check."
        );
    } finally {
      active.current = null;
      setPending(false);
    }
  }
  function menu(row: ChatRow, title: string, local: boolean) {
    const { id, pinned, archived } = row;
    const main = id === mainId;
    const label = (zh ? "会话操作" : "Chat actions") + " · " + title;
    const state = book.chats.get(id);
    const busy = !!state?.turn || row.busy || !!state?.managing || pending;
    const trigger = (
      <Button
        theme="borderless"
        type="tertiary"
        icon={<IconMore size="large" />}
        disabled={busy}
        aria-haspopup="menu"
        aria-label={label}
        title={label}
      />
    );
    if (busy) return trigger;
    return (
      <Dropdown
        trigger="click"
        clickToHide
        position="bottomRight"
        render={
          <Dropdown.Menu>
            {!main && !local && (
              <Dropdown.Item
                icon={<IconEdit />}
                onClick={() => show({ kind: "title", id, name: row.title })}
              >
                {rename}
              </Dropdown.Item>
            )}
            {!main && !local && (
              <Dropdown.Item
                icon={pinned ? <IconPinOff /> : <IconPin />}
                onClick={() => void run(id, { kind: "pinned", value: !pinned })}
              >
                {pinned ? (zh ? "取消置顶" : "Unpin") : zh ? "置顶" : "Pin"}
              </Dropdown.Item>
            )}
            {!local && (
              <Dropdown.Item
                icon={<IconBranch />}
                onClick={() => void run(id, { kind: "fork" })}
              >
                {zh ? "创建分支" : "Fork chat"}
              </Dropdown.Item>
            )}
            {!main && !local && (
              <Dropdown.Item
                icon={archived ? <IconFolderOpen /> : <IconArchive />}
                onClick={() =>
                  void run(id, { kind: "archived", value: !archived })
                }
              >
                {archived
                  ? zh
                    ? "取消归档"
                    : "Unarchive"
                  : zh
                    ? "归档"
                    : "Archive"}
              </Dropdown.Item>
            )}
            {!main && !local && <Dropdown.Divider />}
            {!main && (
              <Dropdown.Item
                icon={<IconDelete />}
                type="danger"
                onClick={() =>
                  show({ kind: local ? "discard" : "delete", id, name: title })
                }
              >
                {local ? (zh ? "丢弃草稿" : "Discard draft") : t("Delete")}
              </Dropdown.Item>
            )}
          </Dropdown.Menu>
        }
      >
        {trigger}
      </Dropdown>
    );
  }
  const notice = error && (
    <Banner type="danger" description={error} onClose={() => setError("")} />
  );
  function submit() {
    if (!dialog || invalid || saving) return;
    void run(
      dialog.id,
      dialog.kind === "title"
        ? { kind: "title", value: name }
        : { kind: dialog.kind }
    );
  }
  const modal = dialog && (
    <Modal
      visible
      title={
        dialog.kind === "discard"
          ? zh
            ? "丢弃本机草稿？"
            : "Discard local draft?"
          : deleting
            ? zh
              ? "删除会话？"
              : "Delete conversation?"
            : rename
      }
      width="min(420px, 92vw)"
      okText={t(deleting ? "Delete" : "Save")}
      okButtonProps={{
        type: deleting ? "danger" : "primary",
        disabled: invalid,
      }}
      cancelText={t("Cancel")}
      maskClosable={false}
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      onOk={submit}
      onCancel={() => {
        if (!saving) {
          setDialog(undefined);
          setError("");
        }
      }}
    >
      {notice}
      {deleting ? (
        <>
          <strong style={{ overflowWrap: "anywhere" }}>{dialog.name}</strong>
          <p>
            <code>{dialog.id}</code>
          </p>
          <p>
            {dialog.kind === "discard"
              ? zh
                ? "草稿和附件会从本机移除。"
                : "The draft and attachments will be removed from this browser."
              : zh
                ? "会话记录和本机草稿将被删除，此操作无法撤销。"
                : "This deletes the conversation history and local draft. This cannot be undone."}
          </p>
        </>
      ) : (
        <>
          <Input
            value={name}
            autoFocus
            disabled={saving}
            aria-label={rename}
            onChange={setName}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              )
                submit();
            }}
          />
          {invalid && (
            <small role="alert">
              {zh
                ? "请输入 1–80 个字符的单行名称。"
                : "Enter a single line of 1–80 characters."}
            </small>
          )}
        </>
      )}
    </Modal>
  );
  return { menu, modal, error: !dialog && notice };
}
