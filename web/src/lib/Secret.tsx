// Просьба секрета — карточкой: в ленте на месте вызова и в «Устройстве» проекта. Значение живёт только в поле: уходит из него в сейф и стирается;
// в черновики страницы, в разговор и в сессию оно не попадает.
import { alike, type InputOf, lendable, peopleList, secretDeny, secretList, secretPut, type SecretRow, sessionName, shopPath } from "@sb/protocol";
import { IconArrowUpRight, IconCircleCheck, IconEye, IconEyeOff, IconKey, IconKeyOff, IconLock } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import { act } from "../api.ts";
import { NONE, useCall, usePress } from "../common.tsx";
import { day, hhmm } from "./time.ts";
import "./secret.css";

/** Поля секрета: по переменной — закрытое поле. Подпись нужна паре: логин и пароль путают; слово дала та, кто просит. */
export function Seal({ row, go, done, children }: { row: SecretRow; go: string; /** легло в сейф */ done?: () => void; children?: ReactNode }) {
  const [v, set] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [seen, setSeen] = useState(false), vars = Object.entries(row.vars), full = vars.every(([x]) => v[x]?.trim());
  const send = async () => {
    if (!full || busy) return;
    setBusy(true);
    const r = await act(secretPut, { project: row.project, name: row.name, values: Object.fromEntries(vars.map(([x]) => [x, v[x].trim()])) } satisfies InputOf<typeof secretPut>);
    if (r) (set({}), done?.());
    setBusy(false);
  };
  // проверка правописания и автозамена шлют набранное наружу или запоминают его: у закрытого поля их нет
  const off = { placeholder: "Вставьте сюда", "data-seen": seen || undefined, autoComplete: "off", autoCorrect: "off", autoCapitalize: "none", spellCheck: false, "data-1p-ignore": true, "data-lpignore": "true" } as const;
  return (
    <form style={{ display: "contents" }} autoComplete="off" onSubmit={(e) => (e.preventDefault(), void send())}>
      {vars.map(([x, word], i) => (
        <label key={x} className="sec-field">
          {vars.length > 1 && <span>{word}<small className="mono">{x}</small></span>}
          {/* многострочное всегда: ключ SSH и cookies вставляют целиком, а строка съела бы переводы */}
          <textarea rows={1} className="sec-seal" aria-label={word} enterKeyHint="send" {...off} value={v[x] ?? ""} onChange={(e) => set({ ...v, [x]: e.currentTarget.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send()); }} />
          {i === 0 && <button type="button" className="sec-eye" aria-label={seen ? "Скрыть" : "Показать"} aria-pressed={seen} onClick={() => setSeen((x) => !x)}>{seen ? <IconEyeOff size={18} stroke={1.7} /> : <IconEye size={18} stroke={1.7} />}</button>}
        </label>
      ))}
      <div className="sec-acts"><button type="submit" className="sec-go" disabled={!full || busy}>{go}</button>{children}</div>
    </form>
  );
}

/** Где секрет берут: домен виден целиком — человек решает, туда ли его ведут. */
const Where = ({ to }: { to: string }) => { const u = new URL(to); return <a className="sec-where" href={to} target="_blank" rel="noreferrer"><b>{u.host}</b><span className="trunc">{u.pathname.length > 1 ? u.pathname : ""}</span><IconArrowUpRight size={15} stroke={1.8} /></a>; };

export function SecretAsk({ row }: { row: SecretRow }) {
  const ask = row.ask!, all = useCall(secretList, {}).data?.secrets ?? NONE, names = useCall(peopleList, {}).data?.projects ?? NONE, no = usePress(() => act(secretDeny, { project: row.project, name: row.name }));
  const nameOf = (id: string) => names.find((p) => p.id === id)?.name ?? id, give = (same: NonNullable<SecretRow["same"]>) => act(secretPut, { project: row.project, name: row.name, same });
  // просят не новый, а доступ к лежащему: вводить нечего
  const link = row.put ? undefined : row.same, yes = usePress(() => give(link!)), deny = <button type="button" {...no}>Не дам</button>;
  // похожий уже лежит у другого проекта этого человека: второй раз его не вводят. Прежний свой не подошёл — предлагать нечего
  const same = link || row.put ? [] : all.filter((s) => lendable(s, row.project) && alike(s, row));
  return (
    <section className="sec-ask" data-open data-secret={row.name} aria-label={`${link ? "Нужен доступ" : "Нужен секрет"}: ${row.about}`}>
      <header className="sec-h">
        <IconKey size={18} stroke={1.7} /><b>{row.about}</b>
        {ask.bad && <p className="sec-bad">{row.put ? "Прежний" : "Лежащий"} не подошёл: {ask.bad}</p>}
        <p><b>{sessionName(ask.by)}</b>: {ask.why}. Без него — {ask.without}</p>
      </header>
      {link ? <>
        <span className="sec-from"><IconLock size={16} stroke={1.7} /><span>Уже лежит у проекта <b>{nameOf(link.project)}</b></span></span>
        <div className="sec-acts"><button type="button" className="sec-go" {...yes}>Дать доступ</button>{deny}</div>
      </> : <>
        {row.where && <Where to={row.where} />}
        {same.map((same) => <button key={same.project + same.name} type="button" className="sec-same" onClick={() => void give({ project: same.project, name: same.name })}><IconKey size={16} stroke={1.7} style={{ flex: "none" }} /><span>Дать тот, что уже лежит<small>{same.about} · {nameOf(same.project)}</small></span></button>)}
        <Seal row={row} go="Положить в сейф">{deny}</Seal>
      </>}
    </section>
  );
}

/** Просьба в ленте: пока ждёт — карточка с полем, дальше — чем кончилось. Состояние — нынешнее, из сейфа, а не на час вызова. asked — час просьбы из ответа
 *  на вызов: тот же секрет просят и второй раз, и поле стоит у своей просьбы, а не у каждой прежней. */
export function SecretCard({ project, name, about, asked }: { project: string; name: string; about: string; asked?: number }) {
  const list = useCall(secretList, { project }).data?.secrets, row = list?.find((s) => s.name === name);
  if (row?.ask && row.ask.at === asked) return <SecretAsk row={row} />;
  const put = row?.ask ? undefined : row?.put, no = list && !row?.ask && !put, Icon = put ? IconCircleCheck : no ? IconKeyOff : IconKey;
  return (
    <a className={`sec-said${put ? "" : " no"}`} href={shopPath(project, "setup")}>
      <Icon size={18} stroke={1.7} />
      <span>{row?.about ?? about}{list && <small>{put ? `в сейфе · ${day(put.at)}, ${hhmm(put.at)}` : !row ? "секрета больше нет" : row.ask ? "ждёт вас" : "не дан"}</small>}</span>
    </a>
  );
}
