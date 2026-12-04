import { memo } from "react";
import { IconCloseFill14, IconFileOutline16 } from "../base/icons.tsx";
import { useI18n } from "../../i18n/index.js";
import {
  formatFileSize,
  getExtension,
  type DraftAttachment,
} from "./attachments.ts";
import styles from "./ChatInput.module.css";

export const DraftAttachments = memo(function DraftAttachments({
  items,
  onRemove,
}: {
  items: DraftAttachment[];
  onRemove: (id: string) => void;
}) {
  const { t } = useI18n();
  if (items.length === 0) {
    return null;
  }

  return (
    <div className={styles.attachments} aria-label={t("待发送附件")}>
      {items.map((item) =>
        item.isImage && item.previewUrl ? (
          <div key={item.id} className={styles.attachment} title={item.name}>
            <img src={item.previewUrl} alt={item.name} />
            <button
              type="button"
              className={styles.remove}
              aria-label={t("移除 {name}", { name: item.name })}
              onClick={() => onRemove(item.id)}
            >
              <IconCloseFill14 />
            </button>
          </div>
        ) : (
          <div key={item.id} className={styles.fileCard} title={item.name}>
            <div className={styles.fileCardIcon} aria-hidden="true">
              <IconFileOutline16 />
            </div>
            <div className={styles.fileCardBody}>
              <div className={styles.fileCardName}>{item.name}</div>
              <div className={styles.fileCardMeta}>
                {[
                  getExtension(item.name).toUpperCase(),
                  formatFileSize(item.size),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
            <button
              type="button"
              className={styles.remove}
              aria-label={t("移除 {name}", { name: item.name })}
              onClick={() => onRemove(item.id)}
            >
              <IconCloseFill14 />
            </button>
          </div>
        )
      )}
    </div>
  );
});
