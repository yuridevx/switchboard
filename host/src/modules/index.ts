// Модули Host: порядок списка — порядок вызова. Модуль импортирует чужое только через договор и publicApi соседа.
import type { Module } from "../core/contract.ts";
import { make as chat } from "./chat/chat.ts";
import { make as docs } from "./docs/docs.ts";
import { make as files } from "./files/files.ts";
import { make as machine } from "./machine/machine.ts";
import { make as memory } from "./memory/memory.ts";
import { make as model } from "./model/model.ts";
import { make as persist } from "./persist/persist.ts";
import { make as points } from "./points/points.ts";
import { make as profiles } from "./profiles/profiles.ts";
import { make as work } from "./work/work.ts";

export const modules = (): Module[] => [chat(), files(), model(), profiles(), points(), work(), docs(), memory(), persist(), machine()];
