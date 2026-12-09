import { useEffect, useRef, useState } from "react";
import { MAX_ATTACHMENTS } from "../lib/attachments.ts";
import { useI18n } from "../../i18n/index.ts";
import styles from "./DragMask.module.css";

const hasFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes("Files") ?? false;

export const useFileDrop = (
  containerRef: React.RefObject<HTMLElement | null>,
  onDrop: (files: File[]) => void,
  disabled: boolean
) => {
  const [dragging, setDragging] = useState(false);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || disabled) {
      setDragging(false);
      return undefined;
    }
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (hasFiles(event)) {
        depth += 1;
        setDragging(true);
      }
    };
    const leave = (event: DragEvent) => {
      if (hasFiles(event) && --depth <= 0) {
        depth = 0;
        setDragging(false);
      }
    };
    const over = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
      }
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) {
        onDropRef.current(files);
      }
    };
    el.addEventListener("dragenter", enter);
    el.addEventListener("dragleave", leave);
    el.addEventListener("dragover", over);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("dragenter", enter);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("dragover", over);
      el.removeEventListener("drop", drop);
    };
  }, [containerRef, disabled]);

  return dragging;
};

export const DragMask = () => {
  const { t } = useI18n();
  return (
    <div className={styles.mask} aria-hidden="true">
      <div className={styles.wrap}>
        <svg
          width="92"
          height="68"
          viewBox="0 0 115 84"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <rect
            y="17.0742"
            width="44.1832"
            height="43.6431"
            rx="12"
            transform="rotate(-22.7338 0 17.0742)"
            fill="#9CE5ED"
          />
          <rect
            x="73.4043"
            y="8.54297"
            width="43.7267"
            height="50.5284"
            rx="8"
            transform="rotate(17.403 73.4043 8.54297)"
            fill="#679EFE"
          />
          <path
            d="M77.5088 26.3047L101.057 33.7966"
            stroke="white"
            strokeWidth="3"
          />
          <path
            d="M74.8867 34.5469L98.4353 42.0388"
            stroke="white"
            strokeWidth="3"
          />
          <rect
            x="31.583"
            y="38.6641"
            width="44.9157"
            height="44.3666"
            rx="12"
            transform="rotate(-0.134233 31.583 38.6641)"
            fill="#3964FE"
          />
          <path
            d="M38.9521 73.0337C39.6129 71.7086 41.7113 66.0937 43.5113 61.1663C44.1607 59.3885 46.7484 59.3923 47.4591 61.1465C48.9728 64.8828 50.7969 68.6922 51.9988 69.1925C54.2946 70.1482 57.9854 59.3573 68.0064 70.1801"
            stroke="white"
            strokeWidth="3"
          />
          <circle cx="60.6157" cy="52.247" r="4.38794" fill="white" />
        </svg>
        <div className={styles.title}>{t("松开鼠标添加文件")}</div>
        <div className={styles.desc}>
          {t("支持图片、纯文本、代码与 JSON，最多 {max} 个，单个不超过 2 MB", {
            max: MAX_ATTACHMENTS,
          })}
        </div>
      </div>
    </div>
  );
};
