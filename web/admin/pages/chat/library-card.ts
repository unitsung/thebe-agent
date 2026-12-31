// Render metadata as text. The client resolves the ID against its own connection.
export function libraryLabel(raw: string) {
  if (raw.length > 2048) return;
  try {
    const { provider, kind, episode, song, item_id: id } = JSON.parse(raw);
    if (typeof id !== "string") return;
    if (
      kind === "song" &&
      provider === "navidrome" &&
      /^[\w.:-]{1,256}$/.test(id)
    ) {
      if (
        typeof song?.title !== "string" ||
        !song.title.trim() ||
        song.title.length > 180
      )
        return;
      const details = [song.artist, song.album].filter(
        (value): value is string =>
          typeof value === "string" && !!value.trim() && value.length <= 180
      );
      return {
        source: "Navidrome",
        title: song.title.trim(),
        label: details.join(" · "),
      };
    }
    if (kind !== "episode" || !episode) return;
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
