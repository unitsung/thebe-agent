import clsx from "clsx";
import { AlertCircle } from "lucide-react";
import { useToast } from "../lib/toastState.ts";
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
          <AlertCircle size={16} />
        </span>
      ) : null}
      <span>{message}</span>
    </div>
  );
};
