import { Button, Modal, Space, Toast } from "@douyinfe/semi-ui-19";
import { IconStop, IconSend, IconArrowUp } from "@douyinfe/semi-icons";
import { useRef, useState } from "react";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { commandTurn, type ActiveTurn } from "./turns.ts";
import type { Draft } from "./chat-input.ts";

// SessionTools queue actions use the composer draft, never an implicit resend.
export function TurnControls({
  api,
  id,
  turn,
  own,
  draft,
  consume,
  refresh,
}: {
  api: AdminApi;
  id: string;
  turn: ActiveTurn;
  own: boolean;
  draft: Draft;
  consume: () => void;
  refresh: () => void;
}) {
  const zh = useAdminLocale().language === "zh-CN";
  const locked = useRef(false);
  const [working, setWorking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const canQueue =
    !!draft.text.trim() &&
    draft.text.length <= 8192 &&
    !draft.files?.length &&
    !working;
  async function run(mode: "steer" | "followUp" | "interrupt") {
    if (locked.current) return;
    locked.current = true;
    setWorking(true);
    try {
      await commandTurn(
        api,
        id,
        turn,
        mode,
        mode === "interrupt" ? undefined : draft.text.trim()
      );
      if (mode !== "interrupt") consume();
      Toast.success(zh ? "Core 已接受请求" : "Core accepted the request");
    } catch {
      Toast.warning(
        zh
          ? "未能确认操作结果，请核对当前轮次和历史。"
          : "Unable to confirm. Check the active turn and history."
      );
    } finally {
      locked.current = false;
      setWorking(false);
      setConfirm(false);
      refresh();
    }
  }
  const label = zh ? "中断当前轮次" : "Interrupt current turn";
  return (
    <Space wrap spacing="tight">
      <Button
        size="small"
        icon={<IconArrowUp />}
        disabled={!canQueue}
        onClick={() => void run("steer")}
      >
        {zh ? "插入当前轮次" : "Steer now"}
      </Button>
      <Button
        size="small"
        icon={<IconSend />}
        disabled={!canQueue}
        onClick={() => void run("followUp")}
      >
        {zh ? "排队发送" : "Queue follow-up"}
      </Button>
      {!own && (
        <Button
          size="small"
          type="danger"
          icon={<IconStop />}
          disabled={working}
          onClick={() => setConfirm(true)}
        >
          {label}
        </Button>
      )}
      <Modal
        visible={confirm}
        title={label}
        confirmLoading={working}
        onOk={() => void run("interrupt")}
        onCancel={() => setConfirm(false)}
      >
        {zh
          ? "此轮可能由其他设备发起，中断会影响所有设备。"
          : "This may stop work started on another device."}
      </Modal>
    </Space>
  );
}
