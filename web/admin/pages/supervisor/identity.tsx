import { useEffect, useState } from "react";
import {
  IconAIStrokedLevel1,
  IconMoon,
  IconStar,
  IconSun,
} from "@douyinfe/semi-icons";
import {
  Button,
  Input,
  Radio,
  RadioGroup,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  AGENT_AVATARS,
  DEFAULT_IDENTITY,
  MAX_DISPLAY_NAME,
  RESPONSE_LANGUAGES,
  parseIdentity,
  type AgentIdentity,
} from "../../../../src/agent/settings/identity.ts";
import type { AdminApi } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";

const icons = {
  thebe: IconAIStrokedLevel1,
  moon: IconMoon,
  sun: IconSun,
  star: IconStar,
};

export function AgentIcon({ avatar }: { avatar: AgentIdentity["avatar"] }) {
  const Icon = icons[avatar];
  return <Icon size="extra-large" aria-hidden />;
}

export function useAgentIdentity(apiCall?: AdminApi) {
  const [profile, setProfile] = useState<{
    api: AdminApi;
    identity: AgentIdentity;
  }>();
  useEffect(() => {
    if (!apiCall) return;
    let current = true;
    void apiCall("/v1/settings/agent")
      .then((data) => {
        if (current)
          setProfile({
            api: apiCall,
            identity: parseIdentity(data.identity) ?? DEFAULT_IDENTITY,
          });
      })
      .catch(() => {
        if (current) setProfile(undefined);
      });
    return () => {
      current = false;
    };
  }, [apiCall]);
  const identity =
    profile && profile.api === apiCall ? profile.identity : DEFAULT_IDENTITY;
  return {
    name: identity.displayName,
    avatar:
      identity.avatar === "thebe" ? undefined : (
        <AgentIcon avatar={identity.avatar} />
      ),
  };
}

export function IdentityFields({
  value,
  change,
  disabled,
}: {
  value: AgentIdentity;
  change: (value: AgentIdentity) => void;
  disabled: boolean;
}) {
  const { copy } = useTaskLabels();
  const names = {
    thebe: copy("默认", "Default"),
    moon: copy("月亮", "Moon"),
    sun: copy("太阳", "Sun"),
    star: copy("星星", "Star"),
  };
  const languages = {
    auto: copy("自动", "Auto"),
    "zh-CN": "简体中文",
    "en-US": "English",
  };
  const label = copy("显示名称", "Display name");
  const avatar = copy("头像", "Avatar");
  const language = copy("回复语言", "Reply language");
  return (
    <>
      <div>
        <label htmlFor="supervisor-name">{label}</label>
        <Input
          id="supervisor-name"
          autoFocus
          aria-label={label}
          value={value.displayName}
          onChange={(displayName) => change({ ...value, displayName })}
          disabled={disabled}
        />
        {!parseIdentity(value) && (
          <Typography.Text type="danger">
            {copy(
              `请使用 1 至 ${MAX_DISPLAY_NAME} 个文字、数字或表情，不要包含密钥。`,
              `Use 1–${MAX_DISPLAY_NAME} letters, numbers or emoji. Leave out credentials.`
            )}
          </Typography.Text>
        )}
      </div>
      <div>
        <p>{avatar}</p>
        <RadioGroup
          aria-label={avatar}
          type="button"
          value={value.avatar}
          disabled={disabled}
          onChange={(event) => change({ ...value, avatar: event.target.value })}
        >
          {AGENT_AVATARS.map((icon) => (
            <Radio value={icon} key={icon} aria-label={names[icon]}>
              <span title={names[icon]}>
                <AgentIcon avatar={icon} />
              </span>
            </Radio>
          ))}
        </RadioGroup>
      </div>
      <div>
        <p>{language}</p>
        <RadioGroup
          aria-label={language}
          type="button"
          value={value.responseLanguage}
          disabled={disabled}
          onChange={(event) =>
            change({ ...value, responseLanguage: event.target.value })
          }
        >
          {RESPONSE_LANGUAGES.map((lang) => (
            <Radio value={lang} key={lang}>
              {languages[lang]}
            </Radio>
          ))}
        </RadioGroup>
      </div>
      <small>
        {copy(
          "下轮对话起优先使用所选语言。名称和头像仅用于显示。",
          "The language preference applies from the next chat turn. Your name and icon are for display only."
        )}
      </small>
      <Button
        theme="borderless"
        disabled={disabled}
        onClick={() => change(DEFAULT_IDENTITY)}
      >
        {copy("恢复默认资料", "Restore default profile")}
      </Button>
    </>
  );
}
