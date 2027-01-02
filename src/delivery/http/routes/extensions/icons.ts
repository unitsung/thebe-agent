import { createSourceIcons } from "../../../../agent/extensions/source-icons.ts";
import type { ThebeHttpContext } from "../../context.ts";
import { json } from "../../http-helpers.ts";

const icons = createSourceIcons();

export async function handleIconRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  if (context.path !== "/v1/icons") return undefined;
  if (context.request.method !== "GET") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }
  const icon = await icons.get(context.url.searchParams.get("source") ?? "");
  if (!icon) return json({ ok: false, error: "Icon not found" }, 404);
  return new Response(icon.body, {
    headers: {
      "content-type": icon.type,
      "cache-control": "private, max-age=86400",
      "x-content-type-options": "nosniff",
    },
  });
}
