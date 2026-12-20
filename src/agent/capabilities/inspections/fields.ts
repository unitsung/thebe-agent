export const INSPECTION_FLAGS = [
  "checked_empty",
  "partial_offline",
  "window_limited",
  "truncated_paginated",
] as const;
export type InspectionFlag = (typeof INSPECTION_FLAGS)[number];

export const inspectionFields = {
  refresh: {
    type: "boolean",
    description:
      "Read live data again instead of reusing this turn's inspection.",
  },
  view: {
    type: "string",
    enum: ["summary", "full"],
    description:
      "Use summary for inspections. Use full to page all matching rows.",
  },
  offset: {
    type: "integer",
    minimum: 0,
    description: "Pass page.nextOffset with the same filters.",
  },
  limit: { type: "integer", minimum: 1, maximum: 100 },
};
