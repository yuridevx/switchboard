// Уменьшенная страница записи — одна на списки «Документов» и карту проекта.
/** Адрес миниатюры страницы: та же страница с thumb=1 — панель сайта показывает её без кнопок. */
export const thumbOf = (url: string | undefined) => { if (!url) return undefined; const u = new URL(url); u.searchParams.set("thumb", "1"); return u.href; };
