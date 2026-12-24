// Экраны «Флот»: «Ресурсы» — подписки флота всех видов (Claude — годовые токены, заведённые один раз на весь флот; вход ChatGPT и Antigravity
// записывает инструмент флота): пулы, что дано проектам, полосы и рычаги каналов;
// «План» — ресурсы на оси времени: окна между сбросами и оплата;
// «Провайдеры» — ключи флота, каждый открывает каталог своих моделей; «История» — что система и люди сделали с ресурсами.
import { CLAUDE, isProvider, keysFresh, keysList, keysPool, keysRemove, keysRoute, keysSet, logQuery, peopleList, PROTOCOLS, resourceLabel, resourceMail, resourceName, strategyBill, strategyGet, strategySet, type KeyRow, type FleetLine, type Pool } from "@sb/protocol";
import { ActionIcon, Button, CopyButton, Group, JsonInput, Loader, Menu, PasswordInput, Select, Stack, Text, Textarea, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../../shell/Page.tsx";
import { notifications } from "@mantine/notifications";
import { IconArrowsShuffle, IconCheck, IconCopy, IconDots, IconHourglass, IconKey, IconKeyOff, IconMail, IconPlugConnected, IconPlus, IconRefresh } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { act, api } from "../../api.ts";
import { confirmDanger, Failed, useCall } from "../../common.tsx";
import { type Column, columns } from "../../lib/accounts.ts";
import { Resources, useIcon, Who } from "./Resources.tsx";
import { pdfText } from "../../lib/pdf.ts";
import { PlanPage, spanOf, type Scale } from "./PlanPage.tsx";
import { ago, localWord, nSessions, num, plural } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";

/** «a = b» построчно ⇄ запись. Пустые строки и строки без «=» пропускаются. */
export function parsePairs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0 && line.slice(0, at).trim()) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}
export const pairsText = (r?: Record<string, string>) => Object.entries(r ?? {}).map(([k, v]) => `${k} = ${v}`).join("\n");

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SETUP = "claude setup-token";

/** Новый аккаунт Claude или новый токен прежнего: почта и годовой токен, который печатает `claude setup-token`. Токен уходит ключом флота;
 *  имя новой записи — «вид/почта», у прежней — её имя как есть. */
function TokenForm({ account, onDone }: { /** имя ресурса, чей токен меняют */ account?: string; onDone: () => void }) {
  const [name, setName] = useState(account ? resourceMail(account) : "");
  const [token, setToken] = useState("");
  const ok = EMAIL.test(name.trim()) && token.trim().length > 20;
  const word = account ? "Заменить токен" : "Добавить аккаунт";
  return (
    <Stack gap="sm">
      <TextInput aria-label="Почта аккаунта" placeholder="почта" leftSection={<IconMail size={15} />} disabled={!!account} autoFocus={!account} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <Group gap={6} wrap="nowrap">
        <Text size="sm" className="mono" style={{ background: "var(--surface-2)", borderRadius: 6, padding: "5px 10px" }}>{SETUP}</Text>
        <CopyButton value={SETUP}>{({ copied, copy }) => <Tooltip label="Копировать команду"><ActionIcon variant="subtle" color="gray" aria-label="Копировать команду" onClick={copy}>{copied ? <IconCheck size={16} /> : <IconCopy size={16} />}</ActionIcon></Tooltip>}</CopyButton>
      </Group>
      <PasswordInput aria-label="Токен" placeholder="sk-ant-oat01-…" className="mono" leftSection={<IconKey size={15} />} autoFocus={!!account} value={token} onChange={(e) => setToken(e.currentTarget.value)} />
      <Tooltip label={word}><ActionIcon size="lg" variant="filled" aria-label={word} disabled={!ok} onClick={async () => (await act(keysSet, { name: account ?? resourceName(CLAUDE, name.trim().toLowerCase()), protocol: CLAUDE, value: token.trim() }, account ? "Токен заменён" : "Аккаунт добавлен")) && onDone()}><IconCheck size={18} /></ActionIcon></Tooltip>
    </Stack>
  );
}

/** Вид события аккаунта — по концу имени строки: moved — переход, closed — окно закрыто, token — токен не годен. */
const MOVE_ICON: Record<string, React.ReactNode> = { moved: <IconArrowsShuffle size={14} />, closed: <IconHourglass size={14} />, token: <IconKeyOff size={14} /> };
/** Строка о рычаге аккаунта: значок — его новое положение. */
const moveIcon = (l: FleetLine) => (moveKind(l) === "use" ? useIcon(l.kind ?? "auto") : MOVE_ICON[moveKind(l)]);
const moveKind = (l: FleetLine) => l.msg.slice(l.msg.indexOf(".") + 1);

/** Одно и то же событие — одной строкой: час последнего и сколько раз. Иначе повтор раз в десять секунд вытесняет с экрана всё остальное. */
export function folded(lines: FleetLine[]): Array<FleetLine & { times: number }> {
  const out = new Map<string, FleetLine & { times: number }>();
  for (const l of lines) {
    const key = [l.msg, l.machine, l.why ?? `${l.callsign} ${l.account}`].join("\n"), had = out.get(key);
    if (had) had.times++;
    else out.set(key, { ...l, times: 1 });
  }
  return [...out.values()];
}

/** Слова события: ресурс зовётся в них, как на «Ресурсах», а не полным именем ключа; удалённого ресурса в списке нет — тогда по его имени.
 *  Адрес человека (~почта) бывает той же почтой: он остаётся. */
export function moveText(l: FleetLine, cols: Column[]): Array<string | Column> {
  const own = cols.find((c) => c.name === l.account), text = localWord(l.why ?? [l.callsign, l.account].filter(Boolean).join(" · ")), short = own && resourceLabel(own.name);
  // в журнале час назван по UTC: пояса читателя у службы нет
  const led = own && text.startsWith(`${short}:`) ? [own] : [];
  // нечётные куски — имена ключей
  const parts = (led.length ? text.slice(short!.length) : text).split(/(?<![~\w.-])((?:(?:claude|chatgpt|gemini)\/)?[\w.+-]+@[\w.-]+\.\w+)/);
  return [...led, ...parts.map((x, i) => (i % 2 ? cols.find((c) => c.name === x) ?? (x.includes("/") ? resourceLabel(x) : x) : x))];
}
/** Удачный обмен токена — служебный шаг, а не событие ресурса. */
const routine = (l: FleetLine) => l.msg === "account.out" && l.status === 200;

/** Что система сделала с аккаунтами сама: переходы сессий, закрытые окна, негодные токены — строки истории флота. */
function Moves() {
  const q = useCall(logQuery, { msg: "account.", limit: 200 }, { refetch: 60_000 }), cols = columns(useCall(keysList, {}).data?.keys ?? []);
  if (q.error) return <Failed error={q.error} retry={q.refetch} />;
  if (!q.data) return <Loader size="sm" />;
  const lines = folded(q.data.lines.filter((l) => !routine(l)));
  if (!lines.length) return <Text className="muted">Событий нет</Text>;
  return (
    <div className="card" data-card="history"><div className="moves" data-card="moves">
      {lines.map((l, i) => (
        <div key={`${l.t}-${i}`} className="line move">
          <span className="move-at">{ago(l.t)}</span>
          <span className={`move-kind ${moveKind(l)}`} aria-hidden>{moveIcon(l)}</span>
          <span className="grow" style={{ overflowWrap: "anywhere" }}>{moveText(l, cols).map((x, n) => (typeof x === "string" ? x : <Who key={n} c={x} />))}</span>
          {l.times > 1 && <span className="muted move-m">{num(l.times)} {plural(l.times, "раз", "раза", "раз")}</span>}
          <span className="mono muted move-m">{l.machine}</span>
        </div>
      ))}
    </div></div>
  );
}

/** Адрес провайдера коротко: только имя узла. */
const hostOf = (base: string) => { try { return new URL(base).host; } catch { return base; } };

/** Виды API провайдера — из договора ключей; аккаунт Claude заводится своей формой. */
const KEY_PROTOCOLS = PROTOCOLS.filter(isProvider);
type KeyForm = { name: string; protocol: string; value: string; base: string; settings: string; env: string; /** срок кэша разговора у провайдера, минуты */ cache: string; isNew: boolean };
const formOf = (k?: KeyRow): KeyForm => ({ name: k?.name ?? "", protocol: k?.protocol ?? KEY_PROTOCOLS[0], value: "", base: k?.base ?? "", cache: k?.cache ? String(k.cache) : "", settings: k?.settings ? JSON.stringify(k.settings, null, 2) : "", env: pairsText(k?.env), isNew: !k });

/** Поля формы провайдера → ввод keys.set. Значение не задано — правятся только свойства записанного ключа. */
export function keyInput(f: KeyForm): { ok: true; input: Parameters<typeof api.call<typeof keysSet>>[1] } | { ok: false; why: string } {
  let settings: Record<string, unknown> | undefined;
  if (f.settings.trim()) {
    try {
      settings = JSON.parse(f.settings);
    } catch {
      return { ok: false, why: "Настройки сессии — не JSON" };
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return { ok: false, why: "Настройки сессии — объект JSON" };
  }
  if (!f.name.trim()) return { ok: false, why: "Нужно имя ключа" };
  if (f.name.trim() === CLAUDE) return { ok: false, why: "Имя claude занято аккаунтами Claude" };
  if (f.isNew && !f.value) return { ok: false, why: "Нужно значение ключа" };
  const env = parsePairs(f.env);
  const cache = f.cache.trim() ? Number(f.cache) : 0;
  if (!Number.isFinite(cache) || cache < 0) return { ok: false, why: "Срок кэша — число минут" };
  // форма записанного ключа показывает его свойства целиком: пустое поле — снять; у нового снимать нечего
  return { ok: true, input: { name: f.name.trim(), protocol: f.protocol as never, ...(cache || !f.isNew ? { cache } : {}), ...(f.value ? { value: f.value } : {}), ...(f.base || !f.isNew ? { base: f.base.trim() } : {}), ...(settings || !f.isNew ? { settings: settings ?? {} } : {}), ...(Object.keys(env).length || !f.isNew ? { env } : {}) } };
}

/** Провайдеры: ключ флота открывает весь каталог моделей провайдера; модель выбирают в списке моделей сессии. */
function Providers() {
  const admin = useFleet((f) => !!f.you?.admin);
  const read = useCall(keysList, {}), keys = (read.data?.keys ?? []).filter((k) => isProvider(k.protocol));
  const [f, setF] = useState<KeyForm | null>(null);
  const made = f ? keyInput(f) : null;
  return (<>
    <FailedAny reads={[read]} />
    <div className="card" data-card="providers">
      <Group justify="space-between" wrap="wrap">
        <Text fw={600}>Провайдеры</Text>
        {admin && <Tooltip label="Добавить провайдера"><ActionIcon variant="default" size="sm" aria-label="Добавить провайдера" onClick={() => setF(formOf())}><IconPlugConnected size={15} /></ActionIcon></Tooltip>}
      </Group>
      {keys.map((k) => (
        <div key={k.name} className="line" data-provider={k.name}>
          <div className="grow">
            <Group gap={10} wrap="wrap">
              <Text size="sm" fw={600} className="mono">{k.name}</Text>
              {k.base && <Text size="xs" className="muted mono trunc">{hostOf(k.base)}</Text>}
            </Group>
          </div>
          {admin && (
            <Menu withinPortal position="bottom-end">
              <Menu.Target><ActionIcon variant="subtle" aria-label={`Действия: провайдер ${k.name}`}><IconDots size={16} /></ActionIcon></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => setF(formOf(k))}>Изменить</Menu.Item>
                <Menu.Item color="red" onClick={() => void dropKey(k.name, { title: `Удалить провайдера ${k.name}?`, on: "Они не смогут обращаться к модели:", none: "На этом провайдере сейчас нет сессий.", done: "Провайдер удалён" })}>Удалить…</Menu.Item>
              </Menu.Dropdown>
            </Menu>
          )}
        </div>
      ))}
      {!keys.length && <Text size="sm" className="muted">Провайдеров нет</Text>}
      <Page name="key" opened={!!f} onClose={() => setF(null)} title={f?.isNew ? "Новый провайдер" : `Провайдер ${f?.name}`}>
        {f && (
          <Stack gap="sm">
            <TextInput label="Имя" className="mono" disabled={!f.isNew} value={f.name} onChange={(e) => setF({ ...f, name: e.currentTarget.value })} />
            <Select label="Протокол" data={[...new Set([...KEY_PROTOCOLS, f.protocol])]} value={f.protocol} onChange={(v) => setF({ ...f, protocol: v ?? f.protocol })} allowDeselect={false} />
            <TextInput label="Адрес API" value={f.base} onChange={(e) => setF({ ...f, base: e.currentTarget.value })} />
            <TextInput label="Срок кэша, минут" inputMode="numeric" value={f.cache} onChange={(e) => setF({ ...f, cache: e.currentTarget.value })} />
            <JsonInput label="Настройки сессии" autosize minRows={2} value={f.settings} onChange={(v) => setF({ ...f, settings: v })} />
            <Textarea label="Окружение сессии" placeholder="ИМЯ = значение" autosize minRows={2} className="mono" value={f.env} onChange={(e) => setF({ ...f, env: e.currentTarget.value })} />
            <PasswordInput label={f.isNew ? "Ключ" : "Новый ключ"} value={f.value} onChange={(e) => setF({ ...f, value: e.currentTarget.value })} />
            {made && !made.ok && <Text size="sm" c="red">{made.why}</Text>}
            <Button disabled={!made?.ok} onClick={async () => { if (made?.ok && (await act(keysSet, made.input, "Провайдер сохранён"))) setF(null); }}>Сохранить</Button>
          </Stack>
        )}
      </Page>
    </div>
  </>);
}

/** Удаление записи ключа: проба называет, что на ней идёт сейчас, и только потом — подтверждение. */
async function dropKey(name: string, w: { title: string; on: string; none: string; done: string }, refresh?: () => unknown) {
  const probe = await act(keysRemove, { name, probe: true });
  if (!probe) return;
  const on = probe.sessions ?? [];
  confirmDanger({
    title: w.title, confirm: "Удалить",
    body: on.length ? <><span>На нём идёт {nSessions(on.length)}. {w.on}</span><span className="mono">{on.join(", ")}</span></> : w.none,
    onConfirm: async () => (await act(keysRemove, { name }, w.done)) && refresh?.(),
  });
}

/** Ресурсы флота: записи ключей и числа аккаунтов — у «Ресурсов» и «Плана» одни. Ресурсы всех видов — одним списком: вид задаёт только каналы
 *  и полосы строки; порядок строк — от службы. Числа аккаунта общие для флота: их отдаёт служба ключей. */
function useShelf() {
  const qc = useQueryClient(), keys = useCall(keysList, {});
  // записи служб перечитываются по кадру «изменилось»; числа окон и лента журнала события не несут — их экран перечитывает сам
  const refresh = () => qc.invalidateQueries({ queryKey: [keysList.name] });
  return { keys, cols: columns(keys.data?.keys ?? []), refresh, reread: async () => (await refresh(), qc.invalidateQueries({ queryKey: [logQuery.name] })) };
}

function ResourcesPage() {
  const admin = useFleet((f) => !!f.you?.admin), { keys, cols, refresh, reread } = useShelf(), people = useCall(peopleList, {});
  const [form, setForm] = useState<{ account?: string } | null>(null), [asking, setAsking] = useState(false);
  /** Состав пула; удаление пула снимает его у проектов — с подтверждением, если он не пуст или кому-то дан. */
  const pool = async ({ drop, ...p }: Pool & { drop?: true }) => {
    const write = async () => (await act(keysPool, drop ? { name: p.name, accounts: [], drop } : p)) && refresh();
    const used = (keys.data?.routes ?? []).filter((r) => r.pools?.includes(p.name)).length;
    if (drop && (p.accounts.length || used)) confirmDanger({ title: `Удалить пул «${p.name}»?`, confirm: "Удалить", body: `В пуле ресурсов: ${p.accounts.length}; дан проектам: ${used}. У проектов он снимется; сами ресурсы остаются.`, onConfirm: write });
    else await write();
  };
  // лимиты сбросили у Claude руками: машины сами закрытый аккаунт до его часа не спросят — служба велит им спросить все заново
  const ask = async () => {
    setAsking(true);
    try {
      if (await act(keysFresh, {})) await refresh();
    } finally {
      setAsking(false);
    }
  };
  return (
    <>
      <FailedAny reads={[keys]} />
      <Resources cols={cols} projects={people.data?.projects ?? []} routes={keys.data?.routes ?? []} pools={keys.data?.pools ?? []} admin={admin}
        onSave={async (c, patch) => (await act(keysSet, { name: c.name, protocol: c.kind, ...patch })) && reread()}
        actions={<>
          <Tooltip label="Обновить лимиты"><ActionIcon variant="default" size="sm" aria-label="Обновить лимиты" loading={asking} onClick={() => void ask()}><IconRefresh size={15} /></ActionIcon></Tooltip>
          {admin && <Tooltip label="Добавить аккаунт Claude"><ActionIcon variant="default" size="sm" aria-label="Добавить аккаунт" onClick={() => setForm({})}><IconPlus size={15} /></ActionIcon></Tooltip>}
        </>}
        onRoute={async (route) => (await act(keysRoute, route)) && refresh()} onPool={(p) => void pool(p)} onToken={(c) => setForm({ account: c.name })}
        onRemove={(c) => void dropKey(c.name, { title: `Удалить ресурс ${c.name}?`, on: "Они перейдут на другой ресурс со следующего вызова модели:", none: "На этом ресурсе сейчас нет сессий.", done: "Ресурс удалён" }, refresh)} />
      <Page name="account" opened={!!form} onClose={() => setForm(null)} title={form?.account ? `Токен ${resourceMail(form.account)}` : "Новый аккаунт Claude"}>{form && <TokenForm account={form.account} onDone={() => (setForm(null), void refresh())} />}</Page>
    </>
  );
}

function Plan() {
  const admin = useFleet((f) => !!f.you?.admin), { keys, cols, reread } = useShelf();
  // отрезок плана: масштаб и сдвиг от сегодня; окна на отрезок считает служба плана. При листании строки остаются на месте: пока идёт запрос
  // нового отрезка, календарь рисует прежний ответ
  const [view, setView] = useState<{ scale: Scale; shift: number }>({ scale: "week", shift: 0 }), strategy = useCall(strategyGet, spanOf(view.scale, view.shift), { keep: true });
  /** Счёт: из PDF в браузере вынимается текст, служба плана распознаёт поля и называет срок оплаты; сам файл никуда не уходит. */
  const bill = async (file: File) => {
    const text = await pdfText(file).catch((e: unknown) => void notifications.show({ title: "PDF не прочитан", message: e instanceof Error ? e.message : String(e), color: "red", autoClose: 7000 }));
    const r = text === undefined ? undefined : await act(strategyBill, { text });
    if (r) (notifications.show({ message: `Счёт ${r.bill.invoice ?? ""}: ${resourceLabel(r.bill.account)} · ${r.bill.start} — ${r.bill.end}`, color: "teal" }), await reread());
  };
  return (
    <>
      <FailedAny reads={[keys, strategy]} />
      <PlanPage cols={cols} plans={strategy.data?.accounts ?? []} admin={admin} scale={view.scale} shift={view.shift} onView={(scale, shift) => setView({ scale, shift })} onBill={(file) => void bill(file)}
        onPaid={async (c, since, tier) => (await act(strategySet, { account: c.name, since, tier })) && reread()} />
    </>
  );
}

const FailedAny = ({ reads }: { reads: Array<{ error: unknown; refetch(): unknown }> }) => {
  const error = reads.find((r) => r.error)?.error;
  return error ? <Failed error={error} retry={() => reads.forEach((r) => void r.refetch())} /> : null;
};

const PARTS = { accounts: ResourcesPage, plan: Plan, providers: Providers, history: Moves };
/** part — какой экран: ресурсы, план, провайдеры или история. */
export function Accounts({ part }: { part: keyof typeof PARTS }) {
  const Part = PARTS[part];
  return <Stack><Part /></Stack>;
}
