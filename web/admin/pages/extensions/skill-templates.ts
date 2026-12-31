import acquire from "../../../../.thebe/skills/media-acquire/SKILL.md?raw";
import lookup from "../../../../.thebe/skills/library-lookup/SKILL.md?raw";
import music from "../../../../.thebe/skills/navidrome-recommend/SKILL.md?raw";
import photos from "../../../../.thebe/skills/photo-find/SKILL.md?raw";

// Explicit imports keep workspace skills and private MCP configuration out of Web.
const templates = [
  { name: "library-lookup", label: "Check a media library", content: lookup },
  {
    name: "media-acquire",
    label: "Find and organize episodes",
    content: acquire,
  },
  { name: "navidrome-recommend", label: "Recommend music", content: music },
  { name: "photo-find", label: "Find photos", content: photos },
];

export function availableTemplates(installed: readonly { name: string }[]) {
  const names = new Set(installed.map((skill) => skill.name));
  return templates.filter((template) => !names.has(template.name));
}
