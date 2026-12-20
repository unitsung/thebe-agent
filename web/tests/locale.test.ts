import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi, afterEach } from "vitest";
import {
  AdminLocaleProvider,
  useAdminLocale,
} from "../admin/shared/locale.tsx";
vi.mock("@douyinfe/semi-ui-19", () => ({
  LocaleProvider: ({ children }: { children: unknown }) => children,
}));
afterEach(() => vi.unstubAllGlobals());
function translated(keys: string[]) {
  function Labels() {
    const { t } = useAdminLocale();
    return keys.map(t).join("|");
  }
  return renderToStaticMarkup(
    createElement(AdminLocaleProvider, { children: createElement(Labels) })
  );
}
it("explains both sign-in methods and recovery after an invalid password", () => {
  expect(
    translated(["Account", "Access key", "Invalid username or password"])
  ).toBe(
    "账号登录|访问密钥|账号或密码错误。忘记密码可用所有者密钥登录后重设。"
  );
});
it("translates permissions, scope, revocation and search labels", () => {
  expect(
    translated([
      "configured",
      "read",
      "confirm",
      "admin",
      "project",
      "global",
      "builtin",
      "pending",
      "complete",
      "Search schedules",
      "Search skills",
    ])
  ).toBe(
    "已配置|只读|需要确认|管理员|项目|全局|内置|待处理|已完成|搜索定时任务|搜索技能"
  );
});
it("follows browser language until the operator chooses a language", () => {
  vi.stubGlobal("window", {
    localStorage: { getItem: () => null },
    navigator: { language: "en-GB" },
  });
  expect(translated(["Refresh data"])).toBe("Refresh data");
});
it("honors stored language over browser preferences", () => {
  vi.stubGlobal("window", {
    localStorage: { getItem: () => "zh-CN" },
    navigator: { language: "en-US" },
  });
  expect(translated(["Refresh data"])).toBe("刷新数据");
});
it("renders when the browser denies localStorage", () => {
  vi.stubGlobal("window", {
    get localStorage() {
      throw new DOMException("Denied", "SecurityError");
    },
  });
  expect(
    renderToStaticMarkup(
      createElement(AdminLocaleProvider, { children: "ready" })
    )
  ).toContain("ready");
});
