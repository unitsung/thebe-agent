type Translate = (message: string) => string;

export function requiredField(t: Translate) {
  return [{ required: true, whitespace: true, message: t("Required field") }];
}

export function newPasswordError(value = "", previous?: string) {
  if (!value.trim() || Array.from(value).length < 8)
    return "Use at least 8 characters";
  if (value === previous) return "Choose a different password";
  return "";
}

export function httpUrl(value = "") {
  const text = value.trim();
  if (!/^https?:\/\/[^/\s]/i.test(text) || !URL.canParse(text)) return;
  const url = new URL(text);
  if (!url.username && !url.password) return url;
}

export function fieldError(
  t: Translate,
  check: () => unknown,
  message?: string
) {
  try {
    check();
    return "";
  } catch (error) {
    return t(
      message ?? (error instanceof Error ? error.message : "Required field")
    );
  }
}
