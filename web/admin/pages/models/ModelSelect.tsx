import { useMemo } from "react";
import { Select } from "@douyinfe/semi-ui-19";
import type {
  RuntimeModel,
  RuntimeProvider,
} from "../../../../src/agent/runtime/interface.ts";
import { providerPaths as paths } from "../../../vendor/provider-icons.ts";
import { matchesOption, option } from "../../shared/options.tsx";
import { useAdminLocale } from "../../shared/locale.tsx";
import { modelChoices, modelKey } from "./model-settings.ts";

const brands: [RegExp, string, string][] = [
  [/deepseek/, paths.deepseek, "#416bfa"],
  [/claude/, paths.claude, "#d97757"],
  [/gemini/, paths.googlegemini, "#4285f4"],
  [/gpt|openai/, paths.openai, "currentColor"],
  [/anthropic/, paths.anthropic, "currentColor"],
  [/amazon|bedrock/, paths.amazonwebservices, "#e68b00"],
  [/azure/, paths.microsoftazure, "#0078d4"],
  [/cloudflare/, paths.cloudflare, "#f48120"],
  [/github/, paths.githubcopilot, "currentColor"],
  [/google/, paths.google, "#4285f4"],
  [/mistral/, paths.mistralai, "#fa631c"],
  [/huggingface/, paths.huggingface, "#ca8a04"],
  [/ollama/, paths.ollama, "currentColor"],
  [/openrouter/, paths.openrouter, "#64748b"],
  [/nvidia/, paths.nvidia, "#69a600"],
  [/vercel/, paths.vercel, "currentColor"],
  [/xiaomi/, paths.xiaomi, "#ff6900"],
  [/meta|llama/, paths.meta, "#0668e1"],
  [/qwen|alibaba/, paths.alibabacloud, "#f60"],
  [/perplexity/, paths.perplexity, "#20808d"],
];
export function ProviderIcon({
  id,
  model = "",
}: {
  id: string;
  model?: string;
}) {
  const brand =
    brands.find(([pattern]) => pattern.test(model.toLowerCase())) ??
    brands.find(([pattern]) => pattern.test(id.toLowerCase()));
  return (
    <span className="catalog-icon" aria-hidden="true">
      {brand ? (
        <svg viewBox="0 0 24 24" fill={brand[2]}>
          <path d={brand[1]} />
        </svg>
      ) : (
        <span className="provider-initial">{id.charAt(0).toUpperCase()}</span>
      )}
    </span>
  );
}

export function ModelSelect({
  models,
  providers,
  value,
  onChange,
  disabled,
  className,
}: {
  models: RuntimeModel[];
  providers?: RuntimeProvider[];
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  className?: string;
}) {
  const { t } = useAdminLocale();
  const options = useMemo(
    () =>
      modelChoices(models, providers).map(({ model, label }) =>
        option(
          modelKey(model),
          label,
          <ProviderIcon id={model.providerId} model={model.modelId} />
        )
      ),
    [models, providers]
  );
  return (
    <Select
      className={className}
      aria-label={t("Model")}
      filter={matchesOption}
      searchPosition="dropdown"
      searchPlaceholder={t("Search models by name or ID")}
      disabled={disabled}
      value={value}
      optionList={options}
      onChange={(v) => onChange(String(v))}
    />
  );
}
