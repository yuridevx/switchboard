// Значение ключа: машине — провайдера модели, службам — пароль базы и ключ провайдера компьютеров.
import { CLOUD, DATABASE, isAccount, isProvider, keysValue, Refusal } from "@sb/protocol";
import { type Bound, type Env, handle } from "../../env.ts";
import { askAgain, current } from "./login.ts";
import { inTime } from "./out.ts";
import { db, egress, hasLogin, keyOf, NOT_MODEL, optsOf, type Stored } from "./store.ts";

/** Куда и как машина ходит этим значением: адрес провайдера и прокси. */
const away = (s: Stored) => ({ ...(s.base ? { base: s.base } : {}), ...egress(s) });
/** Пароль базы — соседу по службам (книге метрик): значение ключа вида clickhouse, только проекту, которому ключ принадлежит.
 *  Читается в момент вопроса: смена ключа действует со следующего запроса. Ключа нет, он другого вида или чужого проекта — отказ словом. */
export async function password(env: Env, fleet: string, name: string, project: string): Promise<string> {
  const s = await keyOf(db(env, fleet), name);
  if (!s || s.provider !== DATABASE) throw new Refusal("no_key", `ключа флота ${name} вида ${DATABASE} нет: пароль базы записывает keys_set {name, protocol: "${DATABASE}", value, project}`);
  const own = optsOf(s).project;
  if (own !== project) throw new Refusal("no_key", `ключ ${name} — пароль базы проекта ${own}; проекту ${project} он не дан`);
  return s.value;
}
/** Ключ провайдера компьютеров — соседу по службам (службе заказа), в момент вопроса. */
export async function cloudKey(env: Env, fleet: string, name: string): Promise<string> {
  const s = await keyOf(db(env, fleet), name);
  if (!s || s.provider !== CLOUD) throw new Refusal("no_key", `ключа флота ${name} вида ${CLOUD} нет: ключ провайдера компьютеров записывает keys_set {name, protocol: "${CLOUD}", value}`);
  return s.value;
}

export const valueHandlers: Bound[] = [
  handle(keysValue, async (i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    const s = await keyOf(d, i.name);
    if (!s) throw new Refusal("not_found", `ключа ${i.name} нет`);
    // пароль базы и ключ провайдера компьютеров читают только службы: машине они не нужны
    if (!isAccount(s.provider) && !isProvider(s.provider)) throw new Refusal("no_key", `${i.name} — ${NOT_MODEL[s.provider]}, а не провайдер модели`);
    // свой адрес выхода: провайдер увидел бы аккаунт с чужого адреса — такому компьютеру только аккаунт со своим прокси
    if (ctx.who.foreign && isAccount(s.provider) && !egress(s).proxy) throw new Refusal("no_account", `${i.name}: у компьютера ${ctx.who.addr} свой адрес выхода, а у аккаунта нет своего прокси — задайте его, keys_set {proxy}`);
    if (hasLogin(s.provider)) {
      const login = await current(ctx, s, (work) => inTime(ctx, work, (sec) => new Refusal("upstream", `${i.name}: сервер входа не ответил за ${sec} с`)));
      return { value: login.access, until: askAgain(s, login), ...away(s) };
    }
    return { value: s.value, ...away(s) };
  }),
];
