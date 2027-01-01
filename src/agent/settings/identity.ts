import { containsCredential } from "../security/redaction.ts";

export const AGENT_AVATARS = ["thebe", "star", "moon", "sun"] as const;
export const RESPONSE_LANGUAGES = ["auto", "zh-CN", "en-US"] as const;
export const MAX_DISPLAY_NAME = 32;

export type AgentIdentity = {
  displayName: string;
  avatar: (typeof AGENT_AVATARS)[number];
  responseLanguage: (typeof RESPONSE_LANGUAGES)[number];
};

export const DEFAULT_IDENTITY: Readonly<AgentIdentity> = Object.freeze({
  displayName: "Thebe Agent",
  avatar: "thebe",
  responseLanguage: "auto",
});

export function parseIdentity(value: unknown): AgentIdentity | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { displayName, avatar, responseLanguage } = value as Record<
    string,
    unknown
  >;
  const icon = AGENT_AVATARS.find((item) => avatar === item);
  const language = RESPONSE_LANGUAGES.find((item) => responseLanguage === item);
  if (
    Object.keys(value).length !== 3 ||
    !icon ||
    !language ||
    typeof displayName !== "string" ||
    displayName.length > MAX_DISPLAY_NAME * 2 ||
    [...displayName].length > MAX_DISPLAY_NAME ||
    !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(displayName) ||
    !/^[\p{L}\p{M}\p{N}\p{Extended_Pictographic} ._·'’-]+$/u.test(
      displayName
    ) ||
    containsCredential(displayName)
  )
    return;
  return {
    displayName: displayName.trim(),
    avatar: icon,
    responseLanguage: language,
  };
}

export function languagePreference(identity: AgentIdentity): string {
  switch (identity.responseLanguage) {
    case "zh-CN":
      return "Prefer Simplified Chinese for replies unless the user asks otherwise.";
    case "en-US":
      return "Prefer English for replies unless the user asks otherwise.";
    case "auto":
      return "";
  }
}
