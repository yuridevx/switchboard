// Разделы страницы: адрес, слово, значок — для панели, нижней панели, страниц «Найти» и «Ещё». В панели — пять разделов
// (слово пользователя 1 дек.: «работа, документы, флот … в такой последовательности и настройки, а всё остальное
// в настройки»); остальные (REST) открываются из «Настроек».
import type { LinkState } from "@sb/protocol";
import { IconActivityHeartbeat, IconArchive, IconChartBar, IconLayoutKanban, IconLayoutList, IconFileText, IconServer2, IconSettings } from "@tabler/icons-react";

export const NAV = [
  ["/work", "Работа", IconLayoutList], ["/docs", "Документы", IconFileText], ["/fleet", "Флот", IconServer2], ["/workshop", "Мастерская", IconLayoutKanban], ["/settings", "Настройки", IconSettings],
] as const;
/** Разделы, в которые входят из «Настроек»: пока открыт один из них, в панели подсвечены «Настройки». */
export const REST = [["/archive", "Архив", IconArchive], ["/spend", "Расход", IconChartBar], ["/observe", "Наблюдение", IconActivityHeartbeat]] as const;

/** Клавиша, а не символ на ней: на русской раскладке символ другой, а сокращение то же. */
export const KEY = { usePhysicalKeys: true };

/** Цвет лампы связи с флотом. */
export const LAMP: Record<LinkState, string> = { open: "idle", connecting: "waiting", closed: "failed", stopped: "failed" };
