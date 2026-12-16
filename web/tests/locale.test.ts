import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi, afterEach } from "vitest";
import { AdminLocaleProvider } from "../admin/shared/locale.tsx";
vi.mock("@douyinfe/semi-ui-19", () => ({
  LocaleProvider: ({ children }: { children: unknown }) => children,
}));
afterEach(() => vi.unstubAllGlobals());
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
