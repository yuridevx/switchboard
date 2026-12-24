// Машина: одно место, где видно всё, что о ней известно — связь, сборки Host и Keeper, её сессии, события флота о ней и строки её журнала.
// Без связи — последнее известное и «Поставить заново»: новый компьютер под тем же именем заберёт её сессии. Сюда ведут строка «Вам», карточка «Флота» и палитра.
import { buildsList, dueOf, keeperState, ledgerRead, machineJournal, nameOfRow, partIn } from "@sb/protocol";
import { ActionIcon, Badge, Button, Group, Stack, Text } from "@mantine/core";
import { Page } from "../lib/Page.tsx";
import { IconArrowLeft } from "@tabler/icons-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { alienOf, personWord, useCall, usePower } from "../common.tsx";
import { newPath } from "../shell/NewSession.tsx";
import { HostNow, HostSeries } from "../lib/metrics.tsx";
import { type Catalog, filesOf, rollState } from "../lib/roll.ts";
import { byUrgency, stateOf } from "../lib/state.tsx";
import { ago, day, hhmm } from "../lib/time.ts";
import { awayWord, hostDown, keeperOn, linkOf, machineOfCall, useFleet } from "../store/fleet.ts";
import { AddMachine, hostWord, keeperWord, KIND_WORD, osWord, POWER_LAMP } from "./fleet/Machines.tsx";
import { restartHost } from "./fleet/restart.ts";
import { Row, RowList, saysOf, timeOf } from "./WorkRow.tsx";
import { JournalLines } from "../lib/JournalLines.tsx";

/** Сессии машины — строками списка «Работы» без дерева. Карточки по наведению здесь нет: имя из позывного и чья сессия стоят в строке; машина — сам экран. */
const SHOWS = { doing: true, ticket: false, model: true, when: true, call: false }, still = () => {};

export function Machine() {
  const { name = "" } = useParams();
  const go = useNavigate();
  const m = useFleet((f) => f.machines[name]);
  const sessions = useFleet((f) => f.sessions), you = useFleet((f) => f.you), me = you?.person ?? "", admin = !!you?.admin;
  const [again, setAgain] = useState(false);
  // заказанный без связи спит или встаёт — слова о нём те же, что в списке машин; пропал — как своя
  const { power } = usePower(name), hired = m?.kind === "hired", rests = hired && !m.online && power?.state !== "gone";
  // служба машины живёт и без Host: пока она на связи, причину сбоя и части спрашивают у неё
  const tended = !!m && keeperOn(m), down = !!m && !rests && hostDown(m), mine = m?.owner === me || admin;
  const keeper = useCall(keeperState, tended ? { to: ".keeper@" + name } : null, { refetch: 15_000 });
  const catalog = useCall(buildsList, tended ? { full: true } : null).data as Catalog | undefined, due = dueOf(catalog, name);
  const events = useCall(ledgerRead, { machine: name, limit: 20 });
  // машина для скриптов: Host на ней нет — его журнал, числа и сессии не спрашиваются и не показываются
  const scripts = m?.kind === "scripts";
  const journal = useCall(machineJournal, m?.online && !scripts ? { to: "@" + name, limit: 30 } : null);
  if (!m) return <div className="hole"><span>Такой машины нет: <span className="mono">{name}</span></span></div>;
  const here = Object.values(sessions).filter((s) => machineOfCall(s.callsign) === name).sort(byUrgency({ machines: { [name]: m }, you }));
  const k = keeper.data, host = partIn(k, "host");
  return (
    <div className="scroll">
      <div className="page">
        <Group gap="sm" mb="md" wrap="wrap">
          <ActionIcon variant="subtle" aria-label="К машинам" onClick={() => go("/fleet/machines")}><IconArrowLeft size={18} /></ActionIcon>
          <span className={`lamp ${m.online ? "idle" : power ? POWER_LAMP[power.state] : "off"}`} style={{ marginTop: 0 }} />
          <h1 style={{ fontSize: 20, margin: 0 }}>{m.name}</h1>
          {m.kind && <Badge variant="light" color="gray">{KIND_WORD[m.kind]}</Badge>}
          <Text c={m.online || (rests && !power?.why) ? undefined : "red"}>{m.online ? `на связи ${ago(m.since) === "сейчас" ? "только что" : ago(m.since)}` : `${rests ? awayWord(power) : down ? "Host не на связи" : "без связи"} с ${day(m.since)}, ${hhmm(m.since)}`}</Text>
          <div style={{ flex: 1 }} />
          {m.online && !scripts && <Button size="xs" onClick={() => go(newPath({ machine: m.name }))}>Новая сессия</Button>}
          {/* жива служба машины — компьютер не погиб: поднимают Host, а не ставят машину заново */}
          {down && mine && <Button size="xs" onClick={() => restartHost(m)}>Перезапустить Host</Button>}
          {/* заказанный ставит служба: заново он встаёт заказом, а не приглашением */}
          {!m.online && !hired && !down && mine && <Button size="xs" onClick={() => setAgain(true)}>Поставить заново</Button>}
        </Group>
        <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", alignItems: "start" }}>
          <div className="card">
            <Text fw={600}>{tended ? "Сейчас" : "Последнее известное"}</Text>
            <dl className="kv">
              <dt>Владелец</dt><dd>{personWord(m.owner)}</dd>
              {!scripts && <><dt>Host</dt><dd style={host?.why ? { color: "var(--st-failed)" } : undefined}>{hostWord(m, k)}{host?.since ? ` · с ${hhmm(host.since)}` : ""}</dd></>}
              <dt>Keeper</dt><dd>{keeperWord(m, keeper)}</dd>
              {tended && k && due !== null && <><dt>План</dt><dd>{rollState(m, due, k, filesOf(catalog, due)).word}</dd></>}
              <dt>Система</dt><dd>{osWord(k?.os ?? m.os)}</dd>
            </dl>
            <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => go("/fleet/releases")}>План в «Выпусках»</Button>
          </div>
          {m.online && !scripts && <HostNow machine={m.name} />}
          {!scripts && <div className="card" style={{ gridColumn: "1 / -1", padding: "14px 0 6px" }}>
            <Text fw={600} px={14}>{m.online ? "Сессии" : "Что на ней стояло"}</Text>
            <RowList>{here.map((s) => {
              const st = stateOf(s, me, linkOf({ [name]: m }, s.callsign));
              return <Row key={s.callsign} s={s} st={st} label={nameOfRow(s)} depth={0} says={[s.archiveError && "не сохранилась в архив", saysOf(s, st)].filter(Boolean).join(" · ")} time={timeOf(s, st)} shows={SHOWS} on={{ open: (c) => go(`/work/${c}`), fold: still, grab: still, menu: still }}
                tag={[s.spec.name, alienOf({ sessions, you }, s)].filter(Boolean).join(" · ")} />;
            })}</RowList>
            {!here.length && <Text size="sm" className="muted" px={14} pb={8}>Сессий нет</Text>}
          </div>}
          <div className="card">
            <Text fw={600}>События флота</Text>
            <Stack gap={6}>
              {(events.data?.events ?? []).map((e) => (
                <Group key={e.id} gap="sm" wrap="nowrap" align="start">
                  <Text size="xs" className="muted" style={{ whiteSpace: "nowrap", paddingTop: 2 }}>{day(e.at)}, {hhmm(e.at)}</Text>
                  <Text size="sm" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{e.text}</Text>
                </Group>
              ))}
              {events.data && !events.data.events.length && <Text size="sm" className="muted">Событий нет</Text>}
            </Stack>
          </div>
          {!scripts && <div style={{ gridColumn: "1 / -1" }}><HostSeries machine={m.name} /></div>}
          {m.online && !scripts && (
            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <Group justify="space-between"><Text fw={600}>Журнал машины</Text><Button size="compact-xs" variant="subtle" onClick={() => go(`/observe/machine?m=${m.name}`)}>Весь журнал</Button></Group>
              <JournalLines lines={journal.data?.lines ?? []} />
            </div>
          )}
          {!m.online && !scripts && <div className="card off">{!rests && <Badge color="red" w="fit-content">нет связи</Badge>}<Text size="sm">Журнал машины и управление её сессиями вернутся вместе со связью. Разговоры сессий есть в архиве до последней сохранённой точки.</Text><Button size="xs" variant="default" w="fit-content" onClick={() => go("/archive")}>Открыть архив</Button></div>}
        </div>
      </div>
      <Page opened={again} onClose={() => setAgain(false)} title={`Поставить ${m.name} заново`} name="again"><AddMachine again={m} onClose={() => setAgain(false)} /></Page>
    </div>
  );
}
