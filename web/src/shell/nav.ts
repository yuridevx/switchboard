// Разделы страницы: адрес, слово, значок — для панели, нижней панели, страниц «Найти» и «Ещё». В панели — пять разделов
// (слово пользователя 1 дек.: «работа, документы, флот … в такой последовательности и настройки, а всё остальное
// в настройки»; 24 дек.: ссылка на «Документы» — в основном меню, экран у них — раздел «Проекта»); остальные (REST) открываются из «Настроек».
import type { LinkState } from "@sb/protocol";
import { IconActivityHeartbeat, IconArchive, IconChartBar, IconFileText, IconLayoutList, IconMap2, IconServer2, IconSettings } from "@tabler/icons-react";

export const NAV = [
  ["/work", "Работа", IconLayoutList], ["/workshop", "Проект", IconMap2], ["/docs", "Документы", IconFileText], ["/fleet", "Флот", IconServer2], ["/settings", "Настройки", IconSettings],
] as const;
/** Разделы, в которые входят из «Настроек»: пока открыт один из них, в панели подсвечены «Настройки». */
export const REST = [["/archive", "Архив", IconArchive], ["/spend", "Расход", IconChartBar], ["/observe", "Наблюдение", IconActivityHeartbeat]] as const;

/** Раздел панели по адресу: экран машины — «Флота», архив, расход и наблюдение — «Настроек». */
export const sectionOf = (path: string): string => (path === "/machine" ? "/fleet" : REST.some(([to]) => to === path) ? "/settings" : path);

/** Цвет лампы связи с флотом. */
export const LAMP: Record<LinkState, string> = { open: "idle", connecting: "waiting", closed: "failed", stopped: "failed" };
