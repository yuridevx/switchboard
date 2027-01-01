// Имена в адресах: имя устройства или машины — годно ли, каким стоит в адресе, поле, в которое его пишут; человек коротко. Правило имени — флота (NAME договора).
import { type Halt, haltWord, NAME, personOf } from "@sb/protocol";
import { TextInput, type TextInputProps } from "@mantine/core";

export const okName = (name: string): boolean => NAME.test(name);
/** Негодное имя — словами у поля. */
export const badName = (name: string): string | undefined => okName(name) ? undefined : "Латинские буквы, цифры, «-» и «_», без пробелов; первой — буква или цифра, до 63 знаков";
/** Имя из адреса: @машина или устройство~почта. */
export const nameIn = (addr: string): string => (addr.startsWith("@") ? addr.slice(1) : addr.split("~")[0]);
/** Человек коротко: имя из почты. */
export const shortPerson = (person: string): string => person.slice(1).split("@")[0];
const SERVICE: Record<string, string> = { ".workshop": "мастерская", ".yard": "Верфь" };
/** Остановка человеку: почему и кто просил; остановила сама машина — без имени: её называет строка сессии. */
export const haltSays = (h: Halt): string => {
  const person = personOf(h.by), by = person ? shortPerson(person) : h.by.startsWith("@") ? "" : SERVICE[h.by] ?? h.by;
  return [haltWord(h), by].filter(Boolean).join(" · ");
};
/** Поле имени: пишется строчными. */
export const NameInput = ({ onName, ...p }: Omit<TextInputProps, "onChange"> & { onName: (name: string) => void }) => <TextInput className="mono" {...p} onChange={(e) => onName(e.currentTarget.value.toLowerCase())} />;
