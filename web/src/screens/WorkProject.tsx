// Заголовок проекта в списке «Работы» — его корневая сессия: слева её состояние, рядом с именем проекта — слово о нём самом, а без тикетов — чем занята она, справа — те же клетки, что у
// любой строки. Нажали на заголовок — открылся её разговор; сворачивает шеврон, тянут его — проект встаёт на новое место.
import { projectRemove, type SessionRow, shopPath, type WsRow } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconChevronDown, IconChevronRight, IconDots, IconFolderPlus, IconMessagePlus, IconPlus, IconTicket } from "@tabler/icons-react";
import { memo, type PointerEvent } from "react";
import { Link } from "react-router";
import { confirmDanger } from "../lib/Page.tsx";
import { act } from "../api.ts";
import { type BoardsRead, humanOf } from "../lib/boards.ts";
import { type St, StateMark } from "../lib/state.tsx";
import { count, plural } from "../lib/time.ts";
import { newPath } from "../shell/NewSession.tsx";
import { alike, Face, type Shows, ticketsPath } from "./WorkRow.tsx";
import type { Shop, Verdict } from "./shop/model.ts";
import { useBrief } from "./shop/useBrief.ts";
import { nameParts } from "./shop/words.ts";

export type ProjectActs = { open: (c: string) => void; fold: (id: string) => void; go: (to: string) => void; lift: (id: string, e: PointerEvent) => void; order: (id: string, d: -1 | 1) => void; rename: (id: string, name: string) => void; folder: (project: string) => void };
export type ProjectProps = {
  id: string; word: string; on: ProjectActs; shows: Shows;
  /** корневая: её состояние, слова и время; не назначена или не видна — заголовок сворачивает проект */ root?: SessionRow; st?: St; says?: string; time?: string; stuck?: WsRow[]; holds?: WsRow[]; /** подсказка знака тикета */ tells?: string;
  /** состояния остальных сессий проекта */ sts: St[]; /** у кого-то из них стоит тикет */ jam: boolean; shut: boolean; /** доски: по ним — строка о проекте и вопросы человеку в меню; не прочитаны — ни строки, ни слов корневой */ read?: BoardsRead;
  selected?: boolean; /** на него кладут сессию: она встанет на верхний уровень проекта */ target?: boolean; /** ищут: сколько найдено в проекте; действий у заголовка тогда нет */ found?: number; menu?: "own" | "admin";
  /** место не меняют: его нет вовсе или порядок ещё не прочитан — запись стёрла бы настоящий */ fixed: boolean;
};
/** Идёт ли, сколько дел готово за сутки, чего ждут. Кусок, которому не хватило места, вёрстка убирает целиком. Нажали — страница проекта. */
function Brief({ project, s, word }: { project: string; s: Shop; word: Verdict }) {
  const [c] = s.causes, n = s.over.length;
  return (
    <Link to={shopPath(project)} className="said proj-says" data-grab draggable={false} onClick={(e) => e.stopPropagation()}>
      <span>{word.word}</span>
      {n > 0 && <span>{count(n, "дело", "дела", "дел")} за сутки</span>}
      {c?.hold === "ticket" && <span className="wide-only">{count(c.n, "тикет", "тикета", "тикетов")} {plural(c.n, "ждёт", "ждут", "ждут")} «{nameParts(c.x!.t.title)[0]}»</span>}
    </Link>
  );
}
export const ProjectHead = memo(function ProjectHead({ id, word, on, shows, root, st, says, time, stuck, holds, tells, sts, jam, shut, read, selected, target, found, menu, fixed }: ProjectProps) {
  const c = root?.callsign, press = () => (c ? on.open(c) : found === undefined && on.fold(id)), Chevron = shut ? IconChevronRight : IconChevronDown, brief = useBrief(id, read), asks = humanOf(read?.boards), tickets = asks.length ? asks : [...(stuck ?? []), ...(holds ?? [])];
  return (
    <div className={`grp cl${selected ? " sel" : ""}${target ? " target" : ""}`} role="button" tabIndex={0} data-call={c} aria-current={selected || undefined} data-drag-into={found === undefined ? id : undefined}
      onPointerDown={!fixed && found === undefined ? (e) => on.lift(id, e) : undefined} onClick={press} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && press()}>
      {sts.length > 0 && found === undefined ? <button type="button" className="chev" aria-expanded={!shut} aria-label={`${shut ? "Раскрыть" : "Свернуть"}: ${word}`} onClick={(e) => (e.stopPropagation(), on.fold(id))}><Chevron /></button> : <span className="chev" />}
      {st && <StateMark st={st} />}
      <Face s={root} st={st} name={<>{word}{found !== undefined && <span className="n">{found}</span>}</>} says={says} time={time} shows={shows} under={sts} jam={jam} shut={shut} stuck={stuck} holds={holds} tells={tells} brief={found !== undefined ? undefined : brief ? <Brief project={id} {...brief} /> : read ? undefined : null} />
      {found === undefined && (
        <span className="grp-acts" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}><span>
          <Tooltip label="Новая сессия в проекте"><ActionIcon size="sm" variant="subtle" className="wide-only" aria-label={`Новая сессия: ${word}`} onClick={() => on.go(newPath(id ? { project: id } : null))}><IconPlus /></ActionIcon></Tooltip>
          {menu && (
            <Menu withinPortal position="bottom-end">
              <Menu.Target><ActionIcon size="sm" variant="subtle" aria-label={`Действия с проектом ${word}`}><IconDots /></ActionIcon></Menu.Target>
              <Menu.Dropdown>
                {tickets.length > 0 && <><Menu.Item leftSection={<IconTicket size={15} />} onClick={() => on.go(ticketsPath(id, tickets))}>{asks.length ? `Вопросы вам: ${asks.length}` : tickets.length > 1 ? `Тикеты: ${tickets.length}` : "Открыть тикет"}</Menu.Item><Menu.Divider /></>}
                <Menu.Item className="narrow-only" leftSection={<IconMessagePlus size={15} />} onClick={() => on.go(newPath({ project: id }))}>Новая сессия</Menu.Item>
                <Menu.Item leftSection={<IconFolderPlus size={15} />} onClick={() => on.folder(id)}>Новая папка…</Menu.Item>
                <Menu.Divider />
                <Menu.Item disabled={fixed} leftSection={<IconArrowUp size={15} />} onClick={() => on.order(id, -1)}>Выше</Menu.Item>
                <Menu.Item disabled={fixed} leftSection={<IconArrowDown size={15} />} onClick={() => on.order(id, 1)}>Ниже</Menu.Item>
                {menu === "admin" && <Menu.Divider />}
                {menu === "admin" && <Menu.Item onClick={() => on.rename(id, word)}>Переименовать проект</Menu.Item>}
                {menu === "admin" && <Menu.Item color="red" onClick={() => confirmDanger({
                  title: `Удалить проект «${word}»?`, confirm: "Удалить",
                  body: "Люди проекта перестанут доставать до машин друг друга через него. Сессии останутся, встанут в «Без проекта» и аккаунтов получать не будут, пока им не назовут другой проект.",
                  onConfirm: async () => (await act(projectRemove, { project: id }, "Проект удалён")),
                })}>Удалить проект</Menu.Item>}
              </Menu.Dropdown>
            </Menu>
          )}
        </span></span>
      )}
    </div>
  );
}, alike);
