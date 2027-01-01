import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  Divider,
  Layout,
  Nav,
  SideSheet,
  Space,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconClose,
  IconHelpCircle,
  IconMenu,
  IconSearch,
  IconSidebar,
  IconStar,
  IconStarStroked,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../shared/locale.tsx";
import type { AdminApi } from "../shared/types.ts";
import logo from "../thebe-icon.svg?no-inline";
import { icons } from "./icons.tsx";
import {
  pages,
  groups,
  validPages,
  sectionKey,
  type AdminSection,
} from "./routes.ts";
import { Spotlight, searchPlaceholder, type ChatSearch } from "./Spotlight.tsx";
import { Guide } from "./Guide.tsx";
import "./shell.css";

function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem("workbench-" + key) ?? "[]"
    );
    if (Array.isArray(value))
      return value.filter((item) => typeof item === "string");
  } catch {
    /* Private browsing */
  }
  return [];
}
function saveList(key: string, value: string[]) {
  try {
    localStorage.setItem("workbench-" + key, JSON.stringify(value));
  } catch {
    /* Keep the current page usable. */
  }
}

export function Workbench({
  section,
  navigate,
  actions,
  chats,
  apiCall,
  openTasks,
  firstLogin,
  children,
}: {
  section: AdminSection;
  navigate: (page: AdminSection) => void;
  actions: ReactNode;
  chats: ChatSearch;
  apiCall: AdminApi;
  openTasks: (id: string) => void;
  firstLogin: boolean;
  children: ReactNode;
}) {
  const { t, language } = useAdminLocale();
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState(false);
  const [guide, setGuide] = useState(
    () => firstLogin || readList("setup")[0] === "started"
  );
  const [favorites, setFavorites] = useState(() =>
    validPages(readList("favorites"))
  );
  const [recent, setRecent] = useState(() => validPages(readList("recent")));
  const [closed, setClosed] = useState(() => readList("closed"));
  const [compact, setCompact] = useState(
    () => readList("nav")[0] === "compact"
  );
  const [expandChat, setExpandChat] = useState(false);
  const inChat = section === "Chat";
  const rail = inChat ? !expandChat : compact;
  const favorite = favorites.includes(section);
  const group = pages.find(([key]) => key === section)![2];
  function go(key: AdminSection) {
    setMobile(false);
    setSearch(false);
    navigate(key);
  }
  useEffect(() => {
    setRecent((prev) =>
      [section, ...prev.filter((key) => key !== section)].slice(0, 5)
    );
    setClosed((prev) => prev.filter((key) => key !== group));
    if (!inChat) setExpandChat(false);
    window.scrollTo(0, 0);
    document.title = t(section) + " · Thebe Web";
  }, [section, group, inChat, t]);
  useEffect(() => saveList("closed", closed), [closed]);
  useEffect(() => saveList("favorites", favorites), [favorites]);
  useEffect(() => saveList("recent", recent), [recent]);
  useEffect(() => saveList("nav", compact ? ["compact"] : []), [compact]);
  useEffect(() => {
    if (guide) saveList("setup", ["started"]);
  }, [guide]);
  useEffect(() => {
    function keyDown(e: KeyboardEvent) {
      if (
        mobile &&
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !e.isComposing
      ) {
        setMobile(false);
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !e.isComposing
      ) {
        e.preventDefault();
        if (
          guide ||
          (Array.from(
            document.querySelectorAll(".semi-modal-wrap, .semi-sidesheet")
          ).some(
            (panel) =>
              panel.getClientRects().length &&
              getComputedStyle(panel).visibility !== "hidden"
          ) &&
            !mobile &&
            !search)
        )
          return;
        setMobile(false);
        setSearch((prev) => !prev);
      }
    }
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [guide, mobile, search]);
  const toggle = rail ? t("Expand navigation") : t("Collapse navigation");
  const mark = t(favorite ? "Remove favorite" : "Add favorite");
  const navItem = (key: AdminSection) => ({
    itemKey: key,
    text: t(key),
    icon: icons[key],
  });
  const nav = (narrow: boolean) => (
    <Nav
      className="workbench-nav"
      isCollapsed={narrow}
      key={narrow ? "compact" : "expanded"}
      selectedKeys={[section]}
      subNavMotion={false}
      onSelect={({ itemKey }) => {
        const next = sectionKey(itemKey);
        if (next) go(next);
      }}
      openKeys={groups.filter((g) => !closed.includes(g))}
      onOpenChange={({ openKeys = [] }) =>
        setClosed(groups.filter((g) => !openKeys.includes(g)))
      }
      items={
        narrow
          ? pages.map(([key]) => navItem(key))
          : groups.map((g) => ({
              itemKey: g,
              text: t(g),
              items: pages
                .filter(([, , group]) => group === g)
                .map(([key]) => navItem(key)),
            }))
      }
    />
  );
  return (
    <Layout className="admin-shell">
      <Layout.Header className="topbar workbench-top">
        <div className="workbench-brand">
          <Button
            className="mobile-open"
            icon={<IconMenu size="large" />}
            aria-label={t("Open navigation")}
            type="tertiary"
            theme="borderless"
            onClick={() => setMobile(true)}
          />
          <img src={logo} alt="" width="30" height="30" />
          <Typography.Title heading={5}>Thebe Web</Typography.Title>
          <Tooltip content={toggle}>
            <Button
              className="rail-toggle"
              theme="borderless"
              type="tertiary"
              aria-label={toggle}
              icon={<IconSidebar size="large" />}
              onClick={() =>
                inChat ? setExpandChat(!expandChat) : setCompact(!compact)
              }
            />
          </Tooltip>
        </div>
        <Button
          id="workbench-find"
          theme="light"
          type="tertiary"
          icon={<IconSearch />}
          aria-label={t("Search workbench")}
          onClick={() => setSearch(true)}
        >
          <span>{searchPlaceholder(language)}</span>
          <kbd>{/Mac/i.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
        </Button>
        <Space spacing="tight">
          <Tooltip content={mark}>
            <Button
              id="workbench-star"
              type={favorite ? "primary" : "tertiary"}
              theme="borderless"
              aria-label={mark}
              onClick={() =>
                setFavorites(
                  favorite
                    ? favorites.filter((k) => k !== section)
                    : [section, ...favorites]
                )
              }
              icon={favorite ? <IconStar /> : <IconStarStroked />}
            />
          </Tooltip>
          <Tooltip content={t("Setup guide")}>
            <Button
              id="workbench-guide"
              type="tertiary"
              theme="borderless"
              icon={<IconHelpCircle size="large" />}
              aria-label={t("Setup guide")}
              onClick={() => setGuide(true)}
            />
          </Tooltip>
          <Space className="desktop-preferences" spacing="tight">
            <Divider layout="vertical" />
            {actions}
          </Space>
        </Space>
      </Layout.Header>
      {guide && (
        <Guide
          navigate={go}
          section={section}
          close={() => {
            saveList("setup", ["done"]);
            setGuide(false);
          }}
        />
      )}
      <Layout className="admin-body">
        <Layout.Sider
          className={"admin-sider workbench-side" + (rail ? " compact" : "")}
        >
          {nav(rail)}
        </Layout.Sider>
        {children}
      </Layout>
      <SideSheet
        closable={false}
        title={
          <div className="mobile-nav-title">
            {t("Workbench")}
            <Button
              theme="borderless"
              type="tertiary"
              icon={<IconClose />}
              aria-label={t("Collapse navigation")}
              onClick={() => setMobile(false)}
            />
          </div>
        }
        footer={<Space className="mobile-preferences">{actions}</Space>}
        visible={mobile}
        placement="left"
        bodyStyle={{ padding: 0 }}
        width="min(292px,90vw)"
        onCancel={() => setMobile(false)}
      >
        {mobile && nav(false)}
      </SideSheet>
      {search && (
        <Spotlight
          chats={chats}
          apiCall={apiCall}
          openTasks={(id) => {
            setMobile(false);
            setSearch(false);
            openTasks(id);
          }}
          go={go}
          recent={recent.filter((k) => k !== section)}
          favorites={favorites}
          onClose={() => setSearch(false)}
        />
      )}
    </Layout>
  );
}
