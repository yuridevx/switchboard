// Рабочая сессия экрана «Документы»: кому идут слова человека, что ей уходит само и что открывается вслед за ней.
import { Menu } from "@mantine/core";
import { isUp, type MemoryDoc, message, type SessionRow, siteDb } from "@sb/protocol";
import { IconChevronDown } from "@tabler/icons-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { act } from "../../api.ts";
import { useCall } from "../../common.tsx";
import { stateOf, StateMark } from "../../lib/state.tsx";
import { linkOf, useFleet } from "../../store/fleet.ts";
import type { useLog } from "./book.ts";
import type { Note } from "./shared.tsx";

/** Какая сессия работает: сессии этого проекта, за ними остальные. Ей идут сообщения и комментарии. */
export function SessionPick({ value, project, onPick }: { value: string; project: string; onPick: (callsign: string) => void }) {
  const sessions = useFleet((f) => f.sessions), machines = useFleet((f) => f.machines), me = useFleet((f) => f.you?.person ?? "");
  const nameOf = (s: SessionRow) => s.title ?? s.spec.name;
  const all = Object.values(sessions).filter((s) => isUp(s.state)).sort((a, b) => a.callsign.localeCompare(b.callsign));
  const mine = all.filter((s) => s.spec.project === project), rest = all.filter((s) => s.spec.project !== project);
  const item = (s: SessionRow) => (
    <Menu.Item key={s.callsign} data-session={s.callsign} fw={s.callsign === value ? 700 : undefined} leftSection={<StateMark st={stateOf(s, me, linkOf(machines, s.callsign))} />} onClick={() => onPick(s.callsign)}>
      <span className="tsess-item"><span className="trunc">{nameOf(s)}</span><span className="mono muted trunc">{s.callsign}</span></span>
    </Menu.Item>
  );
  const cur = sessions[value];
  return (
    <Menu position="bottom-start" withinPortal width={320} styles={{ dropdown: { maxHeight: "min(520px, 70vh)", overflowY: "auto" } }}>
      <Menu.Target><button type="button" className="tsess" aria-label="Рабочая сессия" title="Какая сессия работает"><span className="trunc">{cur ? nameOf(cur) : value || "Выбрать сессию"}</span><IconChevronDown size={15} stroke={1.8} /></button></Menu.Target>
      <Menu.Dropdown>
        {mine.map(item)}
        {mine.length > 0 && rest.length > 0 && <Menu.Divider />}
        {rest.map(item)}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Комментарии человека к элементам страниц, которые он ещё не отправил сессии: строки базы сайта. */
const NOTES_SQL = "SELECT id, page, label, text FROM sb_comments WHERE ticket IS NULL ORDER BY id";

/** Комментарий человека к странице сразу уходит рабочей сессии — сообщением о своём документе; отправленное помечается в базе
 *  сайта её именем. Шлёт его один экран — тот, где он написан (wrote): на другом устройстве сессия выбрана другая. Оставшееся с прошлого раза
 *  и написанное не здесь ждёт, пока сессию выберут рукой (take). site — сайт документов проекта; tell — вход открытой страницы.
 *  unsent — записи, чьи комментарии до сессии не дошли: ждут выбора, её нет, она не приняла сообщение или база комментариев не ответила;
 *  went — кому ушёл комментарий к записи, написанный на этом экране. */
export function useNotes(site: string | null, chat: string | undefined, rows: MemoryDoc[], pathOf: (place: string) => string, tell: (m: object) => void) {
  const drafts = useCall(siteDb, site ? { name: site, sql: NOTES_SQL } : null);
  // комментарий помнит свою страницу сайта — путь файла; экран сводит её к документу, чья это страница
  const notes = useMemo(() => ((drafts.data?.rows ?? []) as unknown as Note[]).map((n) => ({ ...n, page: rows.find((r) => r.page === n.page)?.id ?? n.page })), [drafts.data, rows]);
  // экран переживает переход в другой проект, а номера комментариев и имена записей в проектах повторяются: помнится с именем сайта
  const [own, setOwn] = useState<string[]>([]), mine = useMemo(() => notes.filter((n) => own.includes(`${site}/${n.id}`)), [notes, own, site]);
  const sending = useRef(false), [refused, setRefused] = useState(false), [went, setWent] = useState<Record<string, string>>({});
  // повод отправить — новый комментарий или выбранная сессия; остальное берётся нынешним: сменилось оно само — слать нечего
  const send = useEffectEvent(() => {
    if (!site || !chat || !mine.length || sending.current) return;
    sending.current = true;
    void (async () => {
      const ids = mine.map((n) => n.id);
      let sent = true;
      for (const id of new Set(mine.map((n) => n.page))) {
        const r = rows.find((x) => x.id === id);
        sent = !!(await act(message, { to: chat, text: `[${r ? `${pathOf(r.place)} / ${r.title} · page/${r.id}` : id}]\n${mine.filter((n) => n.page === id).map((n) => `«${n.label}»: ${n.text}`).join("\n")}` }));
        if (!sent) break;
      }
      if (sent) await act(siteDb, { name: site, sql: `UPDATE sb_comments SET ticket = ? WHERE ticket IS NULL AND id IN (${ids.map(() => "?").join(",")})`, params: [chat, ...ids] });
      sending.current = false;
      setRefused(!sent);
      if (sent) setWent((was) => ({ ...was, ...Object.fromEntries(mine.map((n) => [`${site}/${n.page}`, chat])) }));
      tell({ sb: "fresh" });
    })();
  });
  useEffect(() => send(), [chat, mine]);
  return {
    wrote: useCallback((note: number) => setOwn((was) => [...was, `${site}/${note}`]), [site]),
    take: () => setOwn(notes.map((n) => `${site}/${n.id}`)),
    went: (doc: string): string | undefined => went[`${site}/${doc}`],
    unsent: (doc: string) => !!drafts.error || notes.some((n) => n.page === doc && (!chat || refused || !own.includes(`${site}/${n.id}`))),
  };
}

/** Документ, который рабочая сессия только что нарисовала, открывается сам: сессия его показывает. Узнаётся по журналу:
 *  новая строка «записал» от этой сессии о записи с одним коммитом. */
export function useDrawn(project: string | undefined, { log, loaded }: Pick<ReturnType<typeof useLog>, "log" | "loaded">, rows: MemoryDoc[], chat: string | undefined, open: (id: string) => void): void {
  const known = useRef<{ project: string; ids: Set<string> } | null>(null), show = useEffectEvent(open);
  useEffect(() => {
    if (!loaded || !project) return;
    const was = known.current, ids = new Set(log.map((e) => e.id));
    const drawn = was?.project === project ? log.find((e) => !was.ids.has(e.id) && e.what === "drew" && e.who === chat && (rows.find((r) => r.id === e.doc)?.rev ?? 1) === 1) : undefined;
    // строка журнала пришла раньше самого документа — подождём его: строка остаётся неучтённой
    if (drawn && !rows.some((r) => r.id === drawn.doc)) ids.delete(drawn.id);
    known.current = { project, ids };
    if (drawn && ids.has(drawn.id)) show(drawn.doc);
  }, [project, log, rows, chat, loaded]);
}
