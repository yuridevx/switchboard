// Слова, общие для страницы и Host.

/** Подпись модели: claude-opus-5-5[1m] → Opus 5.5; незнакомое имя — как есть. */
export function modelName(model: unknown): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?/.exec(String(model ?? ""));
  if (!m) return String(model ?? "");
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}
