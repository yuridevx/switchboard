// Рабочая сессия экрана «Документы»: кому идут слова человека.
import { Menu } from "@mantine/core";
import { isUp, type SessionRow } from "@sb/protocol";
import { IconChevronDown } from "@tabler/icons-react";
import { Lamp } from "../../common.tsx";
import { lampOf, useFleet } from "../../store/fleet.ts";

/** Какая сессия работает: сессии этого проекта, за ними остальные. Ей идут сообщения, комментарии и весть о закреплённом. */
export function SessionPick({ value, project, onPick }: { value: string; project: string; onPick: (callsign: string) => void }) {
  const sessions = useFleet((f) => f.sessions);
  const nameOf = (s: SessionRow) => s.title ?? s.spec.name;
  const all = Object.values(sessions).filter((s) => isUp(s.state)).sort((a, b) => a.callsign.localeCompare(b.callsign));
  const mine = all.filter((s) => s.spec.project === project), rest = all.filter((s) => s.spec.project !== project);
  const item = (s: SessionRow) => (
    <Menu.Item key={s.callsign} data-session={s.callsign} fw={s.callsign === value ? 700 : undefined} leftSection={<Lamp state={lampOf(s)} />} onClick={() => onPick(s.callsign)}>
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
