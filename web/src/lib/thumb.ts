// Уменьшенная страница записи — одна на списки «Документов» и карту проекта.
/** Адрес миниатюры страницы: та же страница с thumb=1 — панель сайта показывает её без кнопок; thumb=scheme — один её главный рисунок. */
export const thumbOf = (url: string | undefined, what = "1") => { if (!url) return undefined; const u = new URL(url); u.searchParams.set("thumb", what); return u.href; };
