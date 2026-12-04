// Вход части «@sb/proxy» — до шага 4 потока 4: удаляется вместе с модулем прокси Host. Через него виден только чистый код провоза вызова:
// диалекты харнесов, перевод Messages API в Responses API и запрос к провайдеру. Дверь, секреты, ключи и рассадка посредника сюда не входят.
export { enter, HOOK_SECRET, type Dialect, type Entered } from "./dialect.ts";
export { countTokens, messages, sendJson } from "./muse/handle.ts";
export { channelUrl, museVersion } from "./muse/headers.ts";
export { encodeSignature, toMetaRequest } from "./muse/request.ts";
export type { Creds } from "./muse/search.ts";
export { MessageReducer, messageStart, StreamTranslator } from "./muse/stream.ts";
export { bytesOf, refusalText, send } from "./upstream.ts";
