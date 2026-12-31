// A model reply may identify an episode. It cannot supply a navigation or playback URL.
export function episodeLabel(raw: string) {
  if (raw.length > 2048) return;
  try {
    const { provider, kind, episode, item_id: id } = JSON.parse(raw);
    if (kind !== "episode" || typeof id !== "string" || !episode) return;
    const source =
      provider === "openlist" &&
      /^[a-f0-9]{20}(?:\.[a-f0-9]{20}){1,5}$/.test(id)
        ? "OpenList"
        : provider === "emby" && /^\d+$/.test(id)
          ? "Emby"
          : undefined;
    const { series, season, number } = episode;
    if (
      !source ||
      typeof series !== "string" ||
      !series.trim() ||
      series.length > 128 ||
      ![season, number].every((n) => Number.isInteger(n) && n > 0 && n <= 9999)
    )
      return;
    return {
      source,
      title: series.trim(),
      label:
        "S" +
        String(season).padStart(2, "0") +
        "E" +
        String(number).padStart(2, "0"),
    };
  } catch {
    return;
  }
}
