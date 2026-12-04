import clsx from "clsx";
import { IconMicFill16, IconMicOutline16 } from "../base/icons.tsx";
import type { VoiceInputStatus } from "./useVoiceInput.ts";
import { useI18n } from "../../i18n/index.js";
import styles from "./VoiceButton.module.css";

export const VoiceButton = ({
  status,
  disabled = false,
  unavailableReason,
  seconds,
  onClick,
}: {
  status: VoiceInputStatus;
  disabled?: boolean;
  unavailableReason?: string;
  seconds: number;
  onClick: () => void;
}) => {
  const { t } = useI18n();
  const recording = status === "recording";
  const label = disabled
    ? (unavailableReason ?? t("当前环境不支持语音输入"))
    : recording
      ? t("停止语音输入")
      : t("语音输入");

  return (
    <>
      {recording ? (
        <span className={styles.timer} role="status">
          {t("录音中 {seconds}s", { seconds })}
        </span>
      ) : null}
      <button
        type="button"
        className={clsx(
          styles.button,
          recording && styles.recording,
          disabled && styles.disabled
        )}
        aria-label={label}
        aria-pressed={recording}
        aria-disabled={disabled}
        title={label}
        onClick={onClick}
      >
        {recording ? (
          <span className={styles.active}>
            <span className={styles.halo} />
            <span className={styles.core} />
            <span className={styles.outline}>
              <IconMicOutline16 />
            </span>
            <span className={styles.glyph}>
              <IconMicFill16 />
            </span>
          </span>
        ) : (
          <IconMicOutline16 />
        )}
      </button>
    </>
  );
};
