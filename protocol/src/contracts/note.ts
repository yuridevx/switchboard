// Замечание к странице: одна форма у записи документа и у выкладки сайта.
import { z } from "../define.ts";

/** Замечание службы к версии документа или к странице сайта: что видно по разметке файла без модели. sign — признак одним словом: называет его тот, кто замечает;
 *  block — блок страницы сайта, к которому замечание относится. */
export const Note = z.object({ sign: z.string(), text: z.string(), block: z.string().optional() });
export type Note = z.infer<typeof Note>;
