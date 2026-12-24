// Уменьшенная страница записи — одна на списки «Документов» и карту проекта.
const withOf = (url: string | undefined, ...keys: string[]) => { if (!url) return undefined; const u = new URL(url); for (const k of keys) u.searchParams.set(k, "1"); return u.href; };
/** Адрес миниатюры страницы: та же страница с thumb=1 — панель сайта показывает её без кнопок. */
export const thumbOf = (url: string | undefined) => withOf(url, "thumb");
/** Адрес схемы — главного рисунка страницы: миниатюра, от которой остался только он (scheme=1). */
export const schemeOf = (url: string | undefined) => withOf(url, "thumb", "scheme");
