import React from "react";
import { Button, Empty, Spin, Tooltip } from "@douyinfe/semi-ui-19";
import { IconAlertCircle, IconRefresh } from "@douyinfe/semi-icons";

// A page's code could not be downloaded: Core is restarting, or was rebuilt.
const CHUNK =
  /dynamically imported module|module script failed|preload CSS|failed to fetch/i;
const RELOADED = "thebe.reloaded";

/** True once per half minute, so a page that stays broken cannot loop. */
function mayReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED));
    if (Date.now() - last < 30000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

export class PageBoundary extends React.Component<
  React.PropsWithChildren<{ resetKey?: string }>,
  { error?: Error; waiting?: boolean }
> {
  state: { error?: Error; waiting?: boolean } = {};
  private timer?: ReturnType<typeof setTimeout>;

  static getDerivedStateFromError(error: Error) {
    return { error, waiting: CHUNK.test(error.message) };
  }

  componentDidCatch(error: Error) {
    if (CHUNK.test(error.message)) this.reconnect();
  }

  // Moving to another page clears the failure of the one left behind.
  componentDidUpdate(previous: { resetKey?: string }) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      clearTimeout(this.timer);
      this.setState({ error: undefined, waiting: false });
    }
  }

  componentWillUnmount() {
    clearTimeout(this.timer);
  }

  private reconnect() {
    this.timer = setTimeout(async () => {
      try {
        // Any answer means Core is back and a reload gets the current files.
        await fetch(location.pathname, { cache: "no-store" });
      } catch {
        this.reconnect();
        return;
      }
      if (mayReload()) location.reload();
      else this.setState({ waiting: false });
    }, 2000);
  }

  render() {
    const { error, waiting } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="load-error">
        <Empty
          image={
            waiting ? (
              <Spin size="large" />
            ) : (
              <IconAlertCircle size="extra-large" />
            )
          }
          title={
            waiting ? "正在重新连接… / Reconnecting…" : "页面出错了 / Error"
          }
        >
          {!waiting && (
            <Tooltip content="重新加载 / Reload">
              <Button
                icon={<IconRefresh />}
                aria-label="重新加载 / Reload"
                onClick={() => location.reload()}
              />
            </Tooltip>
          )}
        </Empty>
      </div>
    );
  }
}
