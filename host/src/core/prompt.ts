import { RULES, YARD_RULES } from "@sb/protocol";

/** Что машина говорит сессии о флоте: её позывной и, если харнес не показывает модели инструкций сервера инструментов, сами правила работы с флотом — у проекта на Верфи они свои. */
export const fleetPrompt = (me: string, tell?: { yard: boolean }): string => `Ты во флоте Switchboard как ${me}. ${tell ? `Как работать с флотом:\n\n${tell.yard ? YARD_RULES : RULES}` : "Как работать с флотом — в инструкциях сервера fleet."}`;
