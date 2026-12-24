// Разделы страницы: адрес, слово, значок — для панели, нижней панели, страниц «Найти» и «Ещё». В панели — четыре раздела
// (слово пользователя 1 дек.: «работа, документы, флот … в такой последовательности и настройки, а всё остальное
// в настройки»; документы с 24 дек. — внутри «Проекта», на том же месте); остальные (REST) открываются из «Настроек».
import type { LinkState } from "@sb/protocol";
import { IconActivityHeartbeat, IconArchive, IconChartBar, IconLayoutList, IconMap2, IconServer2, IconSettings } from "@tabler/icons-react";

export const NAV = [
  ["/work", "Работа", IconLayoutList], ["/workshop", "Проект", IconMap2], ["/fleet", "Флот", IconServer2], ["/settings", "Настройки", IconSettings],
] as const;
/** Разделы, в которые входят из «Настроек»: пока открыт один из них, в панели подсвечены «Настройки». */
export const REST = [["/archive", "Архив", IconArchive], ["/spend", "Расход", IconChartBar], ["/observe", "Наблюдение", IconActivityHeartbeat]] as const;

/** Раздел панели по адресу: «Документы» — часть «Проекта», экран машины — «Флота», архив, расход и наблюдение — «Настроек». */
export const sectionOf = (path: string): string => (path === "/docs" ? "/workshop" : path === "/machine" ? "/fleet" : REST.some(([to]) => to === path) ? "/settings" : path);

/** Клавиша, а не символ на ней: на русской раскладке символ другой, а сокращение то же. */
export const KEY = { usePhysicalKeys: true };

/** Цвет лампы связи с флотом. */
export const LAMP: Record<LinkState, string> = { open: "idle", connecting: "waiting", closed: "failed", stopped: "failed" };
