// Разделы страницы: адрес, слово, значок — для панели, нижней панели, страниц «Найти» и «Ещё». В панели — пять разделов
// (слово пользователя 1 дек.: «работа, документы, флот, фабрика в такой последовательности и настройки, а всё остальное
// в настройки»); остальные (REST) открываются из «Настроек».
import { IconActivityHeartbeat, IconArchive, IconBuildingFactory2, IconChartBar, IconLayoutList, IconLock, IconServer2, IconSettings } from "@tabler/icons-react";

export const NAV = [
  ["/work", "Работа", IconLayoutList], ["/docs", "Документы", IconLock], ["/fleet", "Флот", IconServer2], ["/factory", "Фабрика", IconBuildingFactory2], ["/settings", "Настройки", IconSettings],
] as const;
/** Разделы, в которые входят из «Настроек»: пока открыт один из них, в панели подсвечены «Настройки». */
export const REST = [["/archive", "Архив", IconArchive], ["/spend", "Расход", IconChartBar], ["/observe", "Наблюдение", IconActivityHeartbeat]] as const;

/** Цвет лампы связи с флотом. */
export const LAMP: Record<string, string> = { open: "idle", connecting: "waiting", closed: "failed", stopped: "failed" };
