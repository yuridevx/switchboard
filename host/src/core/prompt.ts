import { RULES } from "@sb/protocol";

/** Что машина говорит сессии о флоте: её позывной и, если харнес не показывает модели инструкций сервера инструментов, сами правила работы с флотом. */
export const fleetPrompt = (me: string, shown: boolean): string => `Ты во флоте Switchboard как ${me}. ${shown ? "Как работать с флотом — в инструкциях сервера fleet." : `Как работать с флотом:\n\n${RULES}`}`;
