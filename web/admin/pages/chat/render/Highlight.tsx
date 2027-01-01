import { memo, useEffect, useReducer, type ReactNode } from "react";
import Prism from "prismjs";
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from "./highlight.ts";

function tokenNode(token: Prism.TokenStream, index: number): ReactNode {
  if (typeof token === "string") return token;
  if (Array.isArray(token)) return token.map(tokenNode);
  return (
    <span className={"token " + token.type} key={index}>
      {tokenNode(token.content, 0)}
    </span>
  );
}

export default memo(function Highlight({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const lang = getHighlightLang(language);
  const ready = lang && isHighlightLoaded(lang);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!lang || ready) return;
    let active = true;
    void loadHighlight(lang).then(
      () => {
        if (active && isHighlightLoaded(lang)) refresh();
      },
      () => {
        // Offline grammar chunks leave the original code intact.
      }
    );
    return () => {
      active = false;
    };
  }, [lang, ready]);

  if (!ready || !lang) return code;
  try {
    return Prism.tokenize(code, Prism.languages[lang]!).map(tokenNode);
  } catch {
    return code;
  }
});
