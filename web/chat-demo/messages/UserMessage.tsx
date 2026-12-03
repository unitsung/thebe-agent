import clsx from "clsx";
import { memo } from "react";
import { CopyButton } from "./CopyButton.tsx";
import styles from "./UserMessage.module.css";

export const UserMessage = memo(function UserMessage({
  text,
  isFirst,
  isLast,
}: {
  text: string;
  isFirst: boolean;
  isLast: boolean;
}) {
  return (
    <div className={clsx(styles.container, isFirst && styles.isFirst)}>
      <div className={styles.bubble}>
        <span className="sr-only">你：</span>
        {text}
      </div>
      <div className={styles.bottom}>
        <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
          <CopyButton text={text} />
        </div>
      </div>
    </div>
  );
});
