// Ключи флота — провайдеры моделей: аккаунты Claude (годовой токен), аккаунты Antigravity и ChatGPT (вход, который служба обновляет сама), аккаунты Kimi (ключ API) и ключи API провайдеров.
// Значение получает только машина. Настройки аккаунта — режимы каналов его вида, метку «беречь Fable» и тариф — называет только список ключей; там же
// пулы ресурсов и что дано проектам. Каждое новое число окна лимита — строка истории флота: по ним видно расход аккаунта во времени.
// Каталог моделей служба спрашивает у провайдера на каждый запрос и копии не держит.
// Лестницу аккаунтов — кто открыт какому каналу, давление, темп, «закрыт до» — считает служба из своих окон правилом договора и отдаёт машине.
import type { Module } from "../../env.ts";
import { catalogHandlers } from "./catalog.ts";
import { ladderHandlers } from "./ladder.ts";
import { listHandlers } from "./list.ts";
import { gone, poolsHandlers } from "./pools.ts";
import { setHandlers } from "./set.ts";
import { valueHandlers } from "./value.ts";
import { NAME } from "./store.ts";

export const keys: Module = {
  name: NAME,
  gone,
  handlers: [
    ...listHandlers, // keys.list, keys.remove
    ...setHandlers, // keys.set
    ...poolsHandlers, // keys.route, keys.pool
    ...ladderHandlers, // keys.ladder, keys.limits, keys.fresh
    ...valueHandlers, // keys.value
    ...catalogHandlers, // keys.models
  ],
};
