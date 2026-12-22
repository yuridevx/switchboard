// Имя устройства или машины: годно ли, каким оно стоит в адресе и поле, в которое его пишут. Правило имени — флота (NAME договора).
import { NAME } from "@sb/protocol";
import { TextInput, type TextInputProps } from "@mantine/core";

export const okName = (name: string): boolean => NAME.test(name);
/** Имя из адреса: @машина или устройство~почта. */
export const nameIn = (addr: string): string => (addr.startsWith("@") ? addr.slice(1) : addr.split("~")[0]);
/** Поле имени: пишется строчными. */
export const NameInput = ({ onName, ...p }: Omit<TextInputProps, "onChange"> & { onName: (name: string) => void }) => <TextInput className="mono" {...p} onChange={(e) => onName(e.currentTarget.value.toLowerCase())} />;
