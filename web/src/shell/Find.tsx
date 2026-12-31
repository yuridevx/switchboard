// Разделы оболочки страницами: «Найти» (сессии, тикеты, машины, папки, проекты, действия), «Ещё» на телефоне, «Клавиши».
import { boardGet, hasWords, nameOfRow, OUTCOME_WORD, peopleList, type Project, workPath, yardGet } from "@sb/protocol";
import { Table, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconSearch } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { NavLink, useNavigate } from "react-router";
import { personWord, readOf, useCall } from "../common.tsx";
import { onYard } from "../lib/boards.ts";
import { stIn, wordOf } from "../lib/state.tsx";
import { useFleet } from "../store/fleet.ts";
import { useScheme } from "../theme.ts";
import { linkWord } from "./link.ts";
import { newPath } from "./NewSession.tsx";
import { RoutePage } from "../lib/Page.tsx";
import { LAMP, NAV, REST } from "./nav.ts";

type Found = { id: string; label: string; about?: string; words: string[]; run: () => void };

/** Что подходит под запрос: все слова запроса есть в названии, описании или ключевых словах; пустой запрос — всё. */
export function findIn<T extends { label: string; about?: string; words: string[] }>(items: T[], q: string): T[] {
  return items.filter((x) => hasWords([x.label, x.about ?? "", ...x.words].join(" "), q));
}

/** Тикеты и дела всех проектов по словам — открытые, за ними закрытые, свежие первыми: ищет служба, и за всё время. Спрашивается, когда человек перестал
 *  печатать; wait — ответ на эти слова ещё идёт. */
function useTickets(projects: Project[] = [], q: string): { tickets: Array<Omit<Found, "run"> & { to: string }>; wait: boolean } {
  const [term] = useDebouncedValue(q.trim(), 250), on = term.length > 1;
  const reads = useQueries({ queries: projects.map(({ id }) => ({ ...readOf(boardGet, { project: id, find: term }), enabled: on })) }), yards = useQueries({ queries: projects.map(({ id }, i) => ({ ...readOf(yardGet, { project: id, find: term }), enabled: on && onYard(reads[i].error) })) });
  const found = !on ? [] : projects.flatMap((p, i) => [
    ...(reads[i].data?.boards ?? []).flatMap((b) => b.tickets.map((t) => ({ id: t.id, title: t.title, over: t.state === "closed", moved: t.moved, about: ["Тикет " + t.id.slice(p.id.length + 1), p.name, b.title, t.outcome && OUTCOME_WORD[t.outcome]] }))),
    ...(yards[i].data?.cases ?? []).map((c) => ({ id: c.id, title: c.title, over: c.state === "over", moved: c.moved ?? 0, about: ["Дело " + c.id.slice(p.id.length + 1), p.name, c.step] })),
  ]);
  found.sort((x, y) => Number(x.over) - Number(y.over) || y.moved - x.moved);
  return {
    tickets: found.map(({ id, title, about }) => ({ id: "t:" + id, label: title, about: about.filter(Boolean).join(" · "), words: [], to: workPath(id) })),
    wait: q.trim().length > 1 && (term !== q.trim() || [...reads, ...yards].some((r) => r.isFetching)),
  };
}

export function Find() {
  const go = useNavigate();
  const { sessions, machines, you } = useFleet();
  const projects = useCall(peopleList, {});
  const scheme = useScheme();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const items: Found[] = useMemo(() => {
    const names = Object.fromEntries((projects.data?.projects ?? []).map((p) => [p.id, p.name]));
    const to = (path: string) => () => go(path, { replace: true });
    return [
      { id: "new", label: "Новая сессия", about: "N", words: [], run: to(newPath()) },
      ...Object.values(sessions).map((s) => {
        const project = names[s.spec.project ?? ""];
        return {
          id: "s:" + s.callsign, label: nameOfRow(s),
          about: `${s.callsign} · ${wordOf(s, stIn({ machines, you }, s))} · ${s.spec.cwd}${project ? ` · ${project}` : ""}`,
          // находится по папке, проекту и по обращению, которое сессия разбирает (вид и ключ инцидента)
          words: [s.spec.cwd, project ?? "", s.spec.name],
          run: to(`/work/${s.callsign}`),
        };
      }),
      ...Object.values(machines).map((m) => ({ id: "m:" + m.name, label: `Машина ${m.name}`, about: m.online ? `на связи · сборка ${m.build ?? "—"}` : "без связи", words: [m.name], run: to(`/machine/${m.name}`) })),
      ...[...NAV, ...REST].map(([path, word]) => ({ id: "n:" + path, label: word, about: "Раздел", words: path === "/workshop" ? ["мастерская", "карта", "доски"] : path === "/docs" ? ["записи", "память"] : [], run: to(path) })),
      { id: "a:deploy", label: "Выпуски: какая сборка где стоит", words: [], run: to("/fleet/releases") },
      { id: "a:accounts", label: "Ресурсы: пулы, полосы и режимы каналов", words: [], run: to("/fleet/accounts") },
      { id: "a:plan", label: "План ресурсов: неделя, сбросы и платежи", words: [], run: to("/fleet/plan") },
      { id: "a:people", label: "Люди и проекты: дать доступ", words: [], run: to("/settings/people") },
      { id: "a:passes", label: "Пропуска: отозвать устройство", words: [], run: to("/settings/passes") },
      { id: "a:alerts", label: "Уведомления на этом устройстве", words: [], run: to("/settings/alerts") },
      { id: "a:fails", label: "Наблюдение: почему запрос отказал", words: [], run: to("/observe/refused") },
      { id: "a:keys", label: "Клавиши", about: "?", words: ["горячие"], run: to("/keys") },
      { id: "a:theme", label: scheme.word, words: ["тема"], run: scheme.flip },
    ];
  }, [sessions, machines, you, scheme.word, scheme.flip, projects.data, go]);
  // слова тикета сверила служба — она смотрит и в суть, которой здесь нет
  const { tickets, wait } = useTickets(projects.data?.projects, q);
  const found: Found[] = [...findIn(items, q).slice(0, 30), ...tickets.slice(0, 30).map(({ to, ...x }) => ({ ...x, run: () => void go(to, { replace: true }) }))];
  const pick = Math.min(at, Math.max(found.length - 1, 0));
  return (
    <RoutePage title="Найти">
      <TextInput autoFocus aria-label="Найти" leftSection={<IconSearch size={18} />} placeholder="Сессия, тикет, папка, проект, машина или действие" value={q}
        onChange={(e) => (setQ(e.currentTarget.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setAt(Math.min(pick + 1, found.length - 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setAt(Math.max(pick - 1, 0)));
          if (e.key === "Enter") found[pick]?.run();
        }} />
      <div role="listbox" aria-label="Найденное" style={{ marginTop: 10 }}>
        {found.map((x, i) => (
          <div key={x.id} role="option" aria-selected={i === pick} tabIndex={-1} className={`row${i === pick ? " sel" : ""}`} style={{ gridTemplateColumns: "1fr" }} onClick={x.run} onMouseEnter={() => setAt(i)}>
            <div style={{ minWidth: 0 }}><div className="t trunc">{x.label}</div>{x.about && <div className="sub trunc">{x.about}</div>}</div>
          </div>
        ))}
        {!found.length && !wait && <Text className="muted" size="sm" mt="sm">Ничего не нашлось</Text>}
      </div>
    </RoutePage>
  );
}

/** «Ещё» на телефоне: разделы, которых нет в нижней панели, поиск, тема, связь. */
export function More() {
  const picture = useFleet();
  const scheme = useScheme();
  return (
    <RoutePage title="Ещё">
      {NAV.filter(([to]) => to === "/settings").map(([to, word, I]) => <NavLink key={to} to={to} className="row morerow"><I size={20} stroke={1.6} /><span>{word}</span></NavLink>)}
      <NavLink to="/find" className="row morerow"><IconSearch size={20} stroke={1.6} /><span>Найти</span></NavLink>
      <button type="button" className="row morerow" onClick={scheme.flip}><scheme.Icon size={20} stroke={1.6} /><span>{scheme.word}</span></button>
      <div className="row morerow" style={{ cursor: "default" }}><span className={`lamp ${LAMP[picture.link]}`} style={{ marginTop: 0, justifySelf: "center" }} /><span>{personWord(picture.you?.person ?? "")} · {linkWord(picture.link)}</span></div>
    </RoutePage>
  );
}

const KEYS: Array<[string, string]> = [
  ["Ctrl K", "Найти: сессии, тикеты, машины, папки, проекты, действия"], ["N", "Новая сессия"], ["J  K", "Вниз и вверх по списку"], ["/", "Поиск в списке «Работы»: название или позывной"], ["I", "Инспектор"],
  ["G затем W D F M T A S O", "Разделы: Работа, Документы, Флот, Проект, Настройки, Архив, Расход, Наблюдение"], ["Enter", "Отправить сообщение"], ["Shift Enter", "Новая строка"], ["Esc", "Отменить перетаскивание"], ["?", "Этот список"],
];

export function Keys() {
  return (
    <RoutePage title="Клавиши">
      <Table verticalSpacing={6}><Table.Tbody>{KEYS.map(([k, what]) => <Table.Tr key={k}><Table.Td style={{ whiteSpace: "nowrap" }}>{k.split("  ").map((x) => <kbd key={x} className="k" style={{ marginRight: 4 }}>{x}</kbd>)}</Table.Td><Table.Td><Text size="sm">{what}</Text></Table.Td></Table.Tr>)}</Table.Tbody></Table>
    </RoutePage>
  );
}
