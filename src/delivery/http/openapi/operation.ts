export type Operation = {
  method: string;
  path: string;
  summary: string;
  tag: string;
  response?: number;
  responseContentType?: string;
  streamResponse?: boolean;
  requestBody?: Record<string, unknown>;
  requestSchema?: string;
  responseSchema?: string;
  alternateResponseSchema?: string;
  extraStatuses?: Array<{
    status: number;
    description: string;
    schema?: string;
  }>;
  parameters?: Array<Record<string, unknown>>;
};

export const idParameter = (name = "id") => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string" },
});
export const queryParameter = (
  name: string,
  schema: Record<string, unknown> = { type: "string" }
) => ({
  name,
  in: "query",
  required: false,
  schema,
});
