import React from "react";
import { Button, IconAlertTriangle, IconRefresh } from "../semi/index.ts";
import { translate } from "../i18n/index.ts";

interface AppErrorBoundaryProps {
  resetKey: string;
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

/** Isolate runtime or lazy-chunk failures to a single app window. */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }
    return (
      <div className="app-error-boundary" role="alert">
        <IconAlertTriangle size="extra-large" />
        <strong>{translate("应用加载或运行出错")}</strong>
        <p>{this.state.error.message || translate("请重试加载该应用")}</p>
        <Button
          theme="solid"
          icon={<IconRefresh />}
          onClick={() => this.setState({ error: null })}
        >
          {translate("重新加载")}
        </Button>
      </div>
    );
  }
}
