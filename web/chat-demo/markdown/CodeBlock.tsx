import { memo, useEffect, useMemo, useReducer, useRef, useState } from "react";
import Prism from "prismjs";
import { copyText } from "../base/clipboard.ts";
import { IconCheckOutline16, IconCopyOutline16 } from "../base/icons.tsx";
import { showToast } from "../base/toastState.ts";
import { useI18n } from "../../i18n/index.js";
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from "./highlight.ts";
import styles from "./CodeBlock.module.css";

const CodeInfoRow = ({
  code,
  infostring,
}: {
  code: string;
  infostring: string;
}) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <div className={styles.container}>
      <span className={styles.name}>{infostring}</span>
      <button
        type="button"
        className={styles.button}
        onClick={async () => {
          if (!(await copyText(code))) {
            showToast(t("复制失败"), "error");
            return;
          }
          setCopied(true);
          clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
        <span>{copied ? t("已复制") : t("复制")}</span>
      </button>
    </div>
  );
};

export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
}: {
  code: string;
  infostring: string;
}) {
  const rerender = useReducer((n: number) => n + 1, 0)[1];
  const lang = getHighlightLang(infostring);
  const loaded = lang !== null && isHighlightLoaded(lang);

  useEffect(() => {
    if (lang === null || loaded) {
      return;
    }
    let unmounted = false;
    loadHighlight(lang).then(
      () => {
        if (!unmounted) {
          rerender();
        }
      },
      () => {
        // Keep plaintext fallback if a grammar chunk fails to load.
      }
    );
    return () => {
      unmounted = true;
    };
  }, [lang, loaded, rerender]);

  const renderedHtml = useMemo(() => {
    const name = lang !== null && loaded ? lang : "plaintext";
    const grammar = Prism.languages[name] ?? Prism.languages.plaintext;
    return Prism.highlight(code, grammar, name);
  }, [code, lang, loaded]);

  return (
    <div className="md-code-block">
      <div className="md-code-block-banner">
        <CodeInfoRow code={code} infostring={infostring} />
      </div>
      <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
    </div>
  );
});
