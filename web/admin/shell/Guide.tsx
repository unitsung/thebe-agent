import { useState } from "react";
import {
  Button,
  Card,
  Space,
  Steps,
  Typography,
  UserGuide,
} from "@douyinfe/semi-ui-19";
import { IconArrowRight, IconCheckCircleStroked } from "@douyinfe/semi-icons";
import { useAdminLocale } from "../shared/locale.tsx";
import type { AdminSection } from "./routes.ts";

const setup = [
  [
    "System settings",
    "Confirm that the workspace and output paths point to your server storage.",
  ],
  [
    "Providers & models",
    "Choose a provider, save its configuration and test a model. The test may incur charges.",
  ],
  ["App push", "Optionally pair your phone or skip this step."],
] as const;
function initialStep() {
  try {
    const stored = Number(sessionStorage.getItem("thebe-guide-step") ?? -1);
    if (Number.isInteger(stored) && stored >= 0 && stored < setup.length)
      return stored;
  } catch {
    /* Resume from welcome when storage is blocked. */
  }
  return -1;
}

export function Guide({
  close,
  section,
  navigate,
}: {
  close: () => void;
  section: AdminSection;
  navigate: (key: AdminSection) => void;
}) {
  const { t } = useAdminLocale();
  const [step, setStep] = useState(initialStep);
  function show(index: number) {
    setStep(index);
    try {
      if (index >= 0 && index < setup.length)
        sessionStorage.setItem("thebe-guide-step", String(index));
      else sessionStorage.removeItem("thebe-guide-step");
    } catch {
      /* Tab persistence is optional. */
    }
    const item = setup[index];
    if (item) navigate(item[0]);
  }
  const finish = () => {
    show(-1);
    close();
  };
  if (step < 0)
    return (
      <UserGuide
        mode="modal"
        visible
        finishText={t("Start setup")}
        onFinish={() => show(0)}
        onSkip={finish}
        steps={[
          {
            title: t("Welcome to Thebe"),
            description: t(
              "Check your server paths, connect a model and pair devices. You can reopen this guide from the header."
            ),
          },
          {
            title: t("Set up your workbench"),
            description: t(
              "Use the settings pages directly. Continue when ready or return later."
            ),
          },
        ]}
      />
    );
  const item = setup[step];
  if (!item)
    return (
      <UserGuide
        visible
        mode="popup"
        position="bottom"
        finishText={t("Finish")}
        onFinish={finish}
        onSkip={finish}
        steps={[
          {
            target: () => document.getElementById("workbench-find")!,
            title: t("Search workbench"),
            description: t("Press Ctrl K or ⌘ K to find a page from anywhere."),
          },
          {
            target: () => document.getElementById("workbench-star")!,
            title: t("Add favorite"),
            description: t("Star a page to move it to the top of search."),
          },
        ]}
      />
    );
  return (
    <Card className="workbench-guide-card">
      <Steps type="basic" size="small" current={step} onChange={show}>
        {setup.map(([label]) => (
          <Steps.Step key={label} title={t(label)} />
        ))}
      </Steps>
      <div className="runtime-summary">
        <Typography.Text>{t(item[1])}</Typography.Text>
        <Space wrap>
          <Button
            size="small"
            type="tertiary"
            theme="borderless"
            onClick={finish}
          >
            {t("Skip guide")}
          </Button>
          {section !== item[0] && (
            <Button size="small" onClick={() => navigate(item[0])}>
              {t(item[0])}
            </Button>
          )}
          <Button
            size="small"
            theme="solid"
            icon={
              step === setup.length - 1 ? (
                <IconCheckCircleStroked />
              ) : (
                <IconArrowRight />
              )
            }
            onClick={() => show(step + 1)}
          >
            {t(step === setup.length - 1 ? "Show shortcuts" : "Continue")}
          </Button>
        </Space>
      </div>
    </Card>
  );
}
