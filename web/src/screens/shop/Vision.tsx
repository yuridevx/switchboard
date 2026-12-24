// «Вижу так» у области: лист с ходом её части, тикет ответственному, ответ «понято так», пока человек у листа, и что с его рисунками стало.
import { boardDo, boardGet, type CallReply, sessionCall, sessionName, type WorkshopDef } from "@sb/protocol";
import { useComputedColorScheme } from "@mantine/core";
import { IconArrowLeft } from "@tabler/icons-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { useCall } from "../../common.tsx";
import { isSee, seeSvg, seeText } from "../../lib/map.ts";
import { count } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";
import { See } from "../atlas/See.tsx";
import { runsOf, type Sketch, svgOf, unlike } from "../atlas/see.ts";
import { useText } from "../docs/book.ts";
import type { Hand } from "./hands.ts";
import type { Item, Shop } from "./model.ts";
import type { Area, Atlas } from "./useMap.ts";

/** Вопрос ответственному: он знает место, а человек — у листа. Ответ — решения, принятые за человека: их дешевле поправить до стройки, чем после. */
const ASK = (part: string, lines: string[], words: string) => `Человек перерисовал «${part}» на карте проекта. Что изменил:\n${lines.map((l) => `- ${l}`).join("\n") || "- ничего, сказал словами"}\nЕго слова: ${words || "нет"}\n\nНазови от двух до четырёх решений, которые ты приняла бы за него, начиная строить: только то, чего на рисунке нет и что меняет поведение, — срок, как часто, о ком, что при отказе, что с прежним. Каждое — строка до 90 знаков, на которую отвечают «да» или «нет, а…», простыми словами, без внутренних имён. Есть необратимое — строка с него: «Необратимо: …». Без вступления.`;
/** Решение, с которым человек не согласен. */
const NOT = "не так: ";
const answersIn = (text: string) => text.split("\n").map((l) => l.replace(/^[\s\-–•*\d.)]+/, "").trim()).filter(Boolean).slice(0, 5);

/** Рисунок человека картинкой: чужой svg в документ не вставляют — в адресе приложения пропуск. */
function Sheet({ svg }: { svg: string }) {
  const dark = useComputedColorScheme("light") === "dark", url = useMemo(() => URL.createObjectURL(new Blob([svg.replace("<svg ", `<svg style="color-scheme:${dark ? "dark" : "light"}" `)], { type: "image/svg+xml" })), [svg, dark]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt="" />;
}

/** Заголовок тикета с рисунком: дальше — имя части. */
const WORD = "Вижу так: ";
const STAGES = ["сказано", "понято", "строится", "построено"];
/** Где рисунок сейчас: ступень не хранится, её говорит сам тикет. */
function stageOf({ t }: Item): { at: number; word: string } {
  const all = t.pieces?.all?.length ?? 0;
  if (t.state === "closed") return { at: 3, word: "построено" };
  if (all) return { at: 2, word: `строится, ${t.pieces!.done ?? 0} из ${all}` };
  return t.refs?.some((r) => r.startsWith("page/d-")) ? { at: 1, word: "понято так" } : { at: 0, word: "сказано" };
}
/** Рисунки у области — новые первыми. */
export function Seen({ s, area, map }: { s: Shop; area: Area; map: Atlas }) {
  const list = [...s.items.values()].filter((x) => isSee(x.t.refs) && map.at(x).area === area.path).sort((a, b) => b.t.since - a.t.since).slice(0, 3);
  return list.length > 0 && <section className="seen" aria-label="Вижу так">{list.map((x) => <One key={x.t.id} x={x} who={area.owner} />)}</section>;
}
function One({ x, who }: { x: Item; who?: string }) {
  const t = useCall(boardGet, { ticket: x.t.id }, { quiet: true }).data?.ticket, svg = t && seeSvg(t.machine), { at, word } = stageOf(x);
  return <Link to={ticketPath(x.t.id)}>{svg && <Sheet svg={svg} />}<b>{x.t.title.replace(WORD, "")}</b><span className="seen-road" aria-label={word}>{STAGES.map((w, i) => <i key={w} className={i <= at ? "on" : ""} />)}<small>{word}{at === 0 && (x.t.holder ? `, у ${sessionName(x.t.holder)}` : who ? `, возьмёт ${who.split(":")[0]}` : "")}</small></span></Link>;
}

type Sent = { ticket: string; who?: string; asks?: string[]; mute?: string };
/** Лист: часть и её ход — в адресе, чтобы «Назад» возвращал к области. */
export function Vision({ s, area, map, def, hands, root, home, project, urlOf }: { s: Shop; area: Area; map: Atlas; def: WorkshopDef; hands: Hand[]; root?: string; home: string; project: string; urlOf: (page: string) => string | undefined }) {
  const [q, setQ] = useSearchParams(), go = useNavigate(), feat = area.feats.find((f) => f.id === q.get("see")) ?? area.feats[0], text = useText({ urlOf }, feat.doc), runs = useMemo(() => (text.data === undefined ? undefined : runsOf(text.data, feat.doc.title)), [text.data, feat.doc.title]), n = Math.min(Number(q.get("run") ?? 0), Math.max(0, (runs?.length ?? 1) - 1));
  const role = def.places.find((p) => p.path === area.path)?.owner, live = hands.find((h) => h.role === role && role)?.s.callsign, to = live ?? root, back = `${home}?${new URLSearchParams({ at: area.path })}`, [sent, setSent] = useState<Sent>();
  const open = area.open.filter((x) => map.at(x).feat === feat.id).length, pickTo = (see: string, run = 0) => { const p = new URLSearchParams(q); p.set("see", see); if (run) p.set("run", String(run)); else p.delete("run"); setQ(p, { replace: true }); };
  const send = async (k: Sketch | undefined, words: string) => {
    const lines = k ? unlike(k) : [], r = await act(boardDo, { do: "post", project, ...(role ? { to: role } : { board: def.events ?? Object.keys(def.boards)[0] }), title: WORD + feat.doc.title, gist: words || lines.join("; "), ready: "у места стоит построенное по этому рисунку, решения человека соблюдены", machine: seeText(feat.id, [...(runs?.[n] ? [`ход: ${runs[n].title}`] : []), ...lines], k && svgOf(k)) });
    if (!r) return;
    setSent({ ticket: r.id, who: to, ...(!to && { asks: [] }) });
    if (!to) return;
    // не ответила — это не отказ рисунку: он уже в тикете, и слова придут туда
    const said = await act(sessionCall, { to, method: "sideQuestion", args: [ASK(feat.doc.title, lines, words)] }, undefined, () => true) as CallReply<"sideQuestion"> | undefined, asks = said?.text ? answersIn(said.text) : [];
    setSent({ ticket: r.id, who: to, asks });
  };
  const head = <header><Link to={back} className="at-back"><IconArrowLeft size={16} stroke={2} />{area.title}</Link><h2>Вижу так</h2></header>;
  if (sent) return <section className="at-in see" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>{head}<Understood sent={sent} done={() => go(back)} /></section>;
  const picks: ReactNode = <>
    <div role="tablist" aria-label="Часть">{area.feats.map((f) => <button key={f.id} type="button" role="tab" aria-selected={f === feat} onClick={() => pickTo(f.id)}>{f.doc.title}</button>)}</div>
    {(runs?.length ?? 0) > 1 && <div role="tablist" aria-label="Ход" className="see-runs">{runs!.map((r, i) => <button key={i} type="button" role="tab" aria-selected={i === n} onClick={() => pickTo(feat.id, i)}>{r.title}</button>)}</div>}
  </>;
  return <See key={`${feat.id} ${n} ${!runs}`} run={runs?.[n]} wait={!runs && !text.error} head={head} picks={picks} send={send} note={<>Возьмёт {area.owner ?? "дежурный по событиям"}{open > 0 && ` · над этим уже ${count(open, "дело", "дела", "дел")}`}</>} />;
}

/** «Понято так»: решения, принятые за человека. Ответы уходят строкой в тот же тикет; ушёл молча — работа идёт по принятому, согласия ему не приписывают. */
function Understood({ sent, done }: { sent: Sent; done: () => void }) {
  const [no, setNo] = useState<Record<number, string>>({}), [yes, setYes] = useState<Record<number, boolean>>({}), { asks, who } = sent, [over, setOver] = useState(false);
  const some = asks?.some((_, i) => yes[i] || no[i]?.trim());
  const tell = async (every?: boolean) => {
    if (every) setYes(Object.fromEntries(asks!.map((_, i) => [i, true])));
    const all = asks!.flatMap((a, i) => (no[i]?.trim() ? [`${NOT}${a} — нужно: ${no[i].trim()}`] : every || yes[i] ? [`да: ${a}`] : [])), bad = all.filter((l) => l.startsWith(NOT));
    if (await act(boardDo, { do: "add", ticket: sent.ticket, line: [bad.length < all.length && `Согласен с ${bad.length ? `${all.length - bad.length} из ${asks!.length}` : "тем, как поняли"}`, ...bad].filter(Boolean).join("; "), machine: `Решения человека — условия готовности:\n${all.map((l) => `- ${l}`).join("\n")}` })) setOver(true);
  };
  if (!asks) return <p className="see-wait" role="status"><i />{who ? <>Ушло. {sessionName(who)} говорит, как поняла, — до минуты</> : "Ушло"} <button type="button" onClick={done}>Не ждать</button></p>;
  if (!asks.length) return <p className="see-wait">Ушло. Как поняли — придёт в <Link to={ticketPath(sent.ticket)}>тикет</Link></p>;
  if (over) return (
    <div className="see-got">
      <h3>Принято — строить будут так</h3>
      <ol>{asks.map((a, i) => <li key={a} className="said"><span>{no[i]?.trim() ? <><s>{a}</s> {no[i]}</> : yes[i] ? a : <>{a} <small>решит сама</small></>}</span></li>)}</ol>
      <div><button type="button" className="main" onClick={done}>К области</button><Link to={ticketPath(sent.ticket)}>Тикет</Link></div>
    </div>
  );
  return (
    <div className="see-got">
      <h3>{who ? `${sessionName(who)}: понято так` : "Понято так"}</h3>
      <ol>{asks.map((a, i) => <li key={a} className={/^необратимо/i.test(a) ? "hard" : ""}><span>{a}</span><button type="button" aria-pressed={!!yes[i]} onClick={() => (setYes({ ...yes, [i]: !yes[i] }), setNo({ ...no, [i]: "" }))}>Да</button><input aria-label={`Нет, а — ${a}`} placeholder="нет, а…" value={no[i] ?? ""} onChange={(e) => (setNo({ ...no, [i]: e.currentTarget.value }), setYes({ ...yes, [i]: false }))} /></li>)}</ol>
      <div><button type="button" className="main" disabled={!some} onClick={() => void tell()}>Ответить</button>{!some && <button type="button" onClick={() => void tell(true)}>Согласен со всем</button>}</div>
    </div>
  );
}
