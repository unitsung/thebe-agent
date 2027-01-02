import { useEffect, useState } from "react";
import { Button, Modal, Spin, Typography } from "@douyinfe/semi-ui-19";
import qrcode from "../../../vendor/qrcode-generator/qrcode.mjs";
import { useAdminLocale } from "../../shared/locale.tsx";
import { CopyButton } from "../chat/CopyButton.tsx";
import {
  appLink,
  paired,
  type Category,
  type ResourceProps,
} from "./MediaQuery.ts";

export function MediaHandoff({
  apiCall,
  onPair,
  item,
  onClose,
}: Pick<ResourceProps, "apiCall" | "onPair"> & {
  item: { category: Category; title?: string };
  onClose: () => void;
}) {
  const zh = useAdminLocale().language === "zh-CN";
  const [state, set] = useState<"loading" | "unpaired" | "failed" | "ready">(
    "loading"
  );
  const [image, show] = useState("");
  const href = appLink(item.category);
  useEffect(() => {
    let active = true;
    void paired(apiCall)
      .then((connected) => {
        if (!active) return;
        if (!connected) {
          set("unpaired");
          return;
        }
        const qr = qrcode(0, "M");
        qr.addData(href);
        qr.make();
        show(qr.createDataURL(5));
        set("ready");
      })
      .catch(() => {
        if (active) set("failed");
      });
    return () => {
      active = false;
    };
  }, [apiCall, href]);
  return (
    <Modal
      visible
      title={zh ? "在 Thebe App 中继续" : "Continue in Thebe App"}
      footer={null}
      onCancel={onClose}
      width="min(400px,94vw)"
    >
      <div className="acp-settings">
        {state === "loading" ? (
          <Spin />
        ) : state === "ready" ? (
          <>
            <div className="qr">
              <img
                src={image}
                alt={zh ? "打开 App 的二维码" : "QR code to open the app"}
              />
            </div>
            <Typography.Text>
              {zh
                ? "请使用已配对的设备。二维码和链接只打开对应分类，不传送服务器、凭据或条目。"
                : "Use your paired device. The code and link open the category only. They carry no server, credentials or items."}
            </Typography.Text>
            {item.title && (
              <div style={{ overflowWrap: "anywhere" }}>
                {item.title}
                <CopyButton
                  text={item.title}
                  label={
                    zh
                      ? "复制标题后到 App 搜索"
                      : "Copy title to search in the app"
                  }
                />
              </div>
            )}
            <Button theme="solid" onClick={() => window.location.assign(href)}>
              {zh ? "打开 App" : "Open app"}
            </Button>
            <Typography.Text type="tertiary">{href}</Typography.Text>
          </>
        ) : (
          <>
            <Typography.Text>
              {state === "failed"
                ? zh
                  ? "无法核实配对状态。"
                  : "Pairing status unavailable."
                : zh
                  ? "没有可用的 iPhone 或 iPad 配对记录。"
                  : "No active iPhone or iPad pairing found."}
            </Typography.Text>
            <Button
              theme="solid"
              onClick={() => {
                onClose();
                onPair();
              }}
            >
              {zh ? "前往设备配对" : "Pair a device"}
            </Button>
          </>
        )}
        <a
          href={zh ? "https://app.thebe.cc/" : "https://app.thebe.cc/en/"}
          target="_blank"
          rel="noopener noreferrer"
        >
          {zh ? "获取 Thebe App" : "Get Thebe App"}
        </a>
      </div>
    </Modal>
  );
}
