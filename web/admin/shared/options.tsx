import type { ReactNode } from "react";

export function option(
  value: string,
  text: string,
  icon: ReactNode,
  keywords = ""
) {
  return {
    value,
    searchText: [text, value, keywords].join(" ").toLowerCase(),
    label: (
      <span className="catalog-option" title={text}>
        {icon}
        <span>{text}</span>
      </span>
    ),
  };
}

export function matchesOption(
  query: string,
  item: { value?: unknown; searchText?: string; label?: unknown }
) {
  const text =
    item.searchText ?? String(item.label ?? item.value).toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((term) => text.includes(term));
}
