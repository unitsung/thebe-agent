import clsx from "clsx";
import { IconToastError16 } from "./icons.tsx";
import { useToast } from "./toastState.ts";
import styles from "./Toast.module.css";

export const Toast = () => {
  const { id, message, tone } = useToast();
  if (!message) {
    return null;
  }
  const error = tone === "error";
  return (
    <div
      key={id}
      className={clsx(styles.toast, error && styles.error)}
      role="status"
    >
      {error ? (
        <span className={styles.icon}>
          <IconToastError16 />
        </span>
      ) : null}
      <span>{message}</span>
    </div>
  );
};
