// План подписок (strategy).
import { Done, request, z } from "../define.ts";
import { Tier } from "./keys.ts";

/** Окно плана — неделя лимита аккаунта: отрезок между двумя сбросами счётчика недели. Непотраченное к концу окна сгорает.
 *  tier — стоит у окон фазы 5x аккаунта Claude: у пары «аккаунт и тариф» счётчик свой, это окно — счётчика 5x. */
export const PlanWindow = z.object({ from: z.number(), to: z.number(), tier: Tier.optional() });
export type PlanWindow = z.infer<typeof PlanWindow>;
/** Полоса плана — одно окно ресурса на отрезке: name — имя окна из полос вида (barsOf); windows — его недели по часу сброса, который назвал
 *  провайдер, целиком каждая, что задевает отрезок; час сброса ещё не назван — окон нет. */
export const PlanLane = z.object({ name: z.string(), windows: z.array(PlanWindow) });
export type PlanLane = z.infer<typeof PlanLane>;
/** Шаг цикла оплаты аккаунта Claude: at — час, tier — что купить в этот час (и сразу нажать кенсел). */
export const PlanStep = z.object({ at: z.number(), tier: Tier });
export type PlanStep = z.infer<typeof PlanStep>;
/** План ресурса на отрезке. kind — вид; lanes — полосы вида. bill — действующая запись подписки ресурса.
 *  paid — до какого часа оплачено. У Claude это цикл «платёж и сразу кенсел»: подписка в этот час кончается. steps — шаги цикла по порядку:
 *  у аккаунта на 10x — «5x» в час paid и «10x» за 36 часов до сброса недели, идущей после той, где 10x кончился (её счётчик 10x выжжен);
 *  у аккаунта на 5x — один шаг «10x» (конец 10x у него — начало оплаченного периода: paid минус месяц). Окна такого аккаунта: 10x до конца 10x,
 *  от него до шага «10x» — окна с tier 5x, от шага «10x» на месяц — прогноз 10x; разрыва между ними нет. Шаги считаются из тарифа ресурса и paid:
 *  тарифа, срока или часа сброса недели нет — шагов нет.
 *  У ChatGPT и Gemini paid — день продления: подписка продлевается сама, окна идут без разрыва, шагов нет. */
export const PlanAccount = z.object({ account: z.string(), lanes: z.array(PlanLane), paid: z.number().optional(), steps: z.array(PlanStep).optional(), bill: z.lazy(() => Bill).optional(), /** записи подписки, чей период начался в дни отрезка: платежи на ленте, и прошлые тоже */ bills: z.array(z.lazy(() => Bill)).optional(), /** платежи Claude на отрезке, записанные часом: час и что куплено, суммы у них нет; счёт того же дня и тарифа — тот же платёж, он стоит в bills */ pays: z.array(PlanStep).optional() });
export type PlanAccount = z.infer<typeof PlanAccount>;
/** Запись подписки ресурса — из счёта или записанная руками (границы подписки); файл и текст счёта нигде не хранятся. invoice — номер счёта или
 *  заказа: у ручной записи его нет. tier — тариф строкой, как его называет продавец (у Claude — 5x или 10x). start и end — дни периода, ГГГГ-ММ-ДД;
 *  by — кто записал. У ресурса запись одна — действующая: с самым поздним началом периода, при равном — записанная позже. */
export const Bill = z.object({ account: z.string(), invoice: z.string().optional(), tier: z.string(), start: z.string(), end: z.string(), amount: z.number(), currency: z.string(), by: z.string() });
export type Bill = z.infer<typeof Bill>;
/** День ГГГГ-ММ-ДД. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** План на отрезке: по каждому ресурсу флота — его полосы, оплата и запись подписки. Считается на каждый запрос из часов сброса окон ресурса. */
export const strategyGet = request("strategy.get", {
  owner: "strategy", target: "service", reads: true, example: {"from":1796256000000,"to":1796860800000}, uses: ["keys"],
  tool: "План подписок на отрезке from — to (мс) по каждому ресурсу. lanes — полосы его окон лимита: windows — отрезки между сбросами счётчика, целиком все, что задевают отрезок, и в прошлом тоже; tier: 5x — окно тарифа 5x, у Claude без tier — 10x, счётчики у них свои; после последнего шага — прогноз на месяц. Непотраченное к концу окна сгорает. paid — до какого часа оплачено: аккаунт Claude после него не берут (кенсел нажат сразу после платежа), у ChatGPT и Gemini это день продления, ресурс работает дальше. steps — шаги оплаты Claude по порядку: {at — час, tier — что купить и сразу нажать кенсел}. bill — действующая запись подписки: номер счёта, тариф, период, сумма, кто записал; bills — записи, чей период начался на отрезке; pays — платежи, записанные часом и ещё без счёта и суммы: {at, tier}.",
  input: z.object({ from: z.number(), to: z.number() }), output: z.object({ accounts: z.array(PlanAccount) }),
});
/** Границы подписки ресурса руками либо час платежа аккаунта Claude с купленным тарифом — одним вызовом что-то одно. */
export const strategySet = request("strategy.set", {
  owner: "strategy", target: "service", admin: true, example: {"account":"chatgpt/a@b.c","start":"2026-11-17","end":"2026-12-17","tier":"ChatGPT Pro","amount":200,"currency":"USD"},
  tool: "Записать оплату ресурса, о которой сказал человек или которую флот не распознал в счёте. Одна из двух форм. Период: account — имя ресурса («вид/почта»), start и end — первый и последний день (ГГГГ-ММ-ДД), tier — тариф (у Claude — 5x или 10x, записывается в ресурс), amount и currency — сумма; все вместе. Период начинается раньше действующей записи — отказ stale. У Claude идущий период ставит и «оплачено до» — свой конец, если срока нет или он раньше. Час платежа — только Claude: account, since — час последнего платежа, мс (заплатил и сразу нажал кенсел), tier — 5x или 10x (без него bad_input): оплачено до того же часа того же числа следующего месяца, после него аккаунт не берут, пока не записан новый платёж или счёт. У ChatGPT и Gemini подписка продлевается сама.",
  input: z.object({ account: z.string(), since: z.number().optional(), start: Day.optional(), end: Day.optional(), tier: z.string().min(1).optional(), amount: z.number().optional(), currency: z.string().min(1).optional() }), output: Done,
});

/** Счёт: текст, вынутый из PDF, распознаётся один раз; остаются поля счёта — записью подписки ресурса. Вид ресурса называет продавец в тексте;
 *  текст не распознан — отказ с названиями ненайденных полей. Аккаунту Claude запись, чей период ещё идёт, называет «оплачено до» — конец дня,
 *  которым кончается её период: часа в счёте нет; срок, записанный часом платежа в тот же день или позже, остаётся. */
export const strategyBill = request("strategy.bill", {
  owner: "strategy", target: "service", admin: true, example: {"text":"Invoice number ABCD1234-0001\nDate of issue December 2, 2026\n…"},
  tool: "Загрузить счёт подписки: text — весь текст счёта из PDF как есть. Продавец называет вид ресурса: Anthropic — Claude, OpenAI — ChatGPT, Google Play — Gemini; ресурс находится по почте из счёта. Распознанные поля становятся его действующей записью; файл и текст не хранятся. У Claude в ресурс записывается и тариф 5x или 10x, а счёт с идущим периодом называет paid — до какого дня оплачено; у ChatGPT и Gemini конец периода — день продления. Отказы: bad_bill — каких полей не нашлось; stale — период раньше действующей записи.",
  input: z.object({ text: z.string() }), output: z.object({ bill: Bill, paid: z.number().optional() }),
});
