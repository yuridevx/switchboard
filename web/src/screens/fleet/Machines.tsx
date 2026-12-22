// «Флот → Машины»: машины строками и приглашение новой машины с командой установки.
import { buildsKeeper, invite, keeperState, type MachineKind, type MachineRow, type SessionRow } from "@sb/protocol";
import { Badge, Button, CopyButton, Group, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { Page } from "../../shell/Page.tsx";
import { useState } from "react";
import { useNavigate } from "react-router";
import { act, fleetBase, sayError } from "../../api.ts";
import { personWord, useCall } from "../../common.tsx";
import { newPath } from "../../shell/NewSession.tsx";
import { ago, nSessions } from "../../lib/time.ts";
import { machineOfCall, useFleet } from "../../store/fleet.ts";

export const HOST_WORD: Record<string, string> = { running: "работает", stopped: "остановлен", failed: "сбой", updating: "обновляется" };

export type MachineOs = "windows" | "linux" | "darwin";
const OS_FILE: Record<MachineOs, string> = { windows: "keeper-windows-amd64.exe", linux: "keeper-linux-amd64", darwin: "keeper-darwin-arm64" };
/** Слово вида машины в строке списка и на её странице. */
export const KIND_WORD: Record<MachineKind, string> = { scripts: "для скриптов" };

/** Команда установки Keeper — служба ОС: приглашение уходит в stdin, не в аргументы; на Windows второй строкой stdin — пароль пользователя
 * службы, его спрашивает PowerShell; на macOS установка сама спросит пароль sudo. link — ссылка на файл Keeper сборки флота: тогда команда
 * сама его скачивает. */
export function installCommand(os: MachineOs, base: string, inviteText: string, link?: { url: string; file: string }): string {
  const file = link?.file ?? OS_FILE[os];
  const get = link ? (os === "windows" ? `curl.exe -L -o ${file} "${link.url}"\n` : `curl -L -o ${file} '${link.url}'\n`) : "";
  return os === "windows"
    ? `${get}$p = Read-Host "Пароль $env:USERNAME" -AsSecureString\n"${inviteText}\`n$([Net.NetworkCredential]::new('', $p).Password)" | .\\${file} install --base ${base}`
    : `${get}chmod +x ${file} && echo '${inviteText}' | ./${file} install --base ${base}`;
}

/** «Пожар»: сколько сессий машины без связи можно поднять на другой — тех, что сохраняли точки в архив. */
export function fireCount(m: Pick<MachineRow, "name" | "online">, sessions: SessionRow[]): number {
  return m.online ? 0 : sessions.filter((s) => machineOfCall(s.callsign) === m.name && s.spec.backup).length;
}


function AddMachine({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [made, setMade] = useState("");
  const [kind, setKind] = useState<"host" | MachineKind>("host");
  const [os, setOs] = useState<MachineOs>("windows");
  const base = fleetBase || "https://fleet.example.com";
  // ссылка на файл Keeper сборки флота: есть — команда скачивает его сама, нет — файл кладут руками
  const link = useCall(buildsKeeper, made ? { os } : null);
  const cmd = installCommand(os, base, made, link.data);
  const where = os === "windows" ? " в PowerShell от администратора" : os === "darwin" ? " в Терминале" : "";
  return (
    <Stack gap="sm">
      <TextInput label="Имя машины" placeholder="laptop" className="mono" value={name} onChange={(e) => setName(e.currentTarget.value.toLowerCase())} disabled={!!made} autoFocus />
      {/* вид несёт приглашение: после выдачи он не меняется. Host под macOS не собирается — macOS бывает только машиной для скриптов */}
      <SegmentedControl value={kind} disabled={!!made} onChange={(v) => { setKind(v); if (v === "host" && os === "darwin") setOs("linux"); }}
        data={[{ value: "host", label: "С сессиями" }, { value: "scripts", label: "Для скриптов" }]} aria-label="Вид машины" />
      <SegmentedControl value={os} onChange={(v) => setOs(v)}
        data={[{ value: "windows", label: "Windows" }, { value: "linux", label: "Linux" }, { value: "darwin", label: "macOS", disabled: kind !== "scripts" }]} aria-label="Система машины" />
      {!made ? (
        <Button disabled={!/^[a-z0-9][a-z0-9_-]*$/.test(name)} onClick={async () => { const r = await act(invite, { addr: "@" + name, ...(kind === "scripts" ? { kind } : {}) }); if (r) setMade(r.invite); }}>Выдать приглашение</Button>
      ) : (
        <>
          {link.error && <Text size="sm" c="red" role="alert">{sayError(link.error)}</Text>}
          <Text size="sm">{link.data ? <>Выполните на машине <span className="mono">{name}</span>{where}: команда скачает Keeper сборки {link.data.build} и поставит его службой.</> : <>Положите файл Keeper из сборки флота на машину <span className="mono">{name}</span> и выполните рядом с ним{where}.</>} Приглашение действует сутки.</Text>
          <pre className="codebox">{cmd}</pre>
          <Group>
            <CopyButton value={cmd}>{({ copied, copy }) => <Button size="xs" variant="default" onClick={copy}>{copied ? "Скопировано" : "Скопировать команду"}</Button>}</CopyButton>
            <Button size="xs" onClick={onClose}>Готово</Button>
          </Group>
        </>
      )}
    </Stack>
  );
}

/** Прототип: заказанное контроллером — сколько держать, цена, потрачено. Спит — не «без связи»: компьютера нет, сессии в облаке. */
const usd = (v: number) => `$${v.toFixed(2).replace(".", ",")}`;
const KEEP = { always: "всегда", sessions: "под задачу", work: "пока есть работа" };
export function Hired({ m }: { m: MachineRow }) {
  const h = m.hired!;
  return <Text size="sm" style={{ whiteSpace: "nowrap" }}>{[h.by, h.what === "machine" && KEEP[h.keep], h.asleep ? "спит" : h.rising && "поднимается", h.price ? `${usd(h.price)} в час · ${usd(h.spent)}` : "бесплатно"].filter(Boolean).join(" · ")}</Text>;
}
function Places({ list }: { list: MachineRow[] }) {
  const go = useNavigate(), sessions = useFleet((f) => f.sessions);
  return (
    <>
      <Text fw={600} mt="sm">Отдельные места</Text>
      <div className="rows">{list.map((m) => {
        const h = m.hired!, s = Object.values(sessions).find((x) => machineOfCall(x.callsign) === m.name);
        return (
          <div key={m.name} className="card mline">
            <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: "1 1 240px" }}><span className={`lamp ${h.asleep ? "off" : h.rising ? "starting" : "busy"}`} style={{ marginTop: 0 }} /><Text fw={600} className="trunc">{s?.title ?? s?.spec.name ?? m.name}</Text></Group>
            <Hired m={m} />
            {s && <Button size="compact-xs" variant="subtle" onClick={() => go(`/work/${s.callsign}`)}>Открыть</Button>}
          </div>
        );
      })}</div>
    </>
  );
}

function MachineCard({ m }: { m: MachineRow }) {
  const go = useNavigate();
  const sessions = useFleet((f) => f.sessions);
  const keeper = useCall(keeperState, m.online ? { to: ".keeper@" + m.name } : null);
  const here = Object.values(sessions).filter((s) => machineOfCall(s.callsign) === m.name);
  const k = keeper.data;
  const fire = fireCount(m, here);
  const scripts = m.kind === "scripts";
  return (
    <div className={`card mline${m.online ? "" : " off"}`}>
      <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: "0 1 190px" }}>
        <span className={`lamp ${m.online && !m.hired?.asleep ? "idle" : "off"}`} style={{ marginTop: 0 }} />
        <Text fw={600} className="trunc" component="button" type="button" style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: "inherit", textDecoration: "underline dotted", textUnderlineOffset: 3 }} onClick={() => go(`/machine/${m.name}`)}>{m.name}</Text>
      </Group>
      {!m.online && <Text size="sm" c="red" style={{ whiteSpace: "nowrap" }}>без связи {ago(m.since)}</Text>}
      <Text size="sm" className="muted" style={{ whiteSpace: "nowrap" }}>{personWord(m.owner)}</Text>
      {m.hired && <Hired m={m} />}
      {m.kind && <Badge size="sm" variant="light" color="gray" style={{ flex: "none" }}>{KIND_WORD[m.kind]}</Badge>}
      {!scripts && !m.hired?.asleep && <Text size="sm" style={{ overflowWrap: "anywhere" }}>Host {!m.online ? `сборка ${m.build ?? "—"}` : k ? `сборка ${k.host.build} · ${HOST_WORD[k.host.state] ?? k.host.state}${k.host.why ? `: ${k.host.why}` : ""}` : `сборка ${m.build ?? "—"}`}</Text>}
      {!m.hired?.asleep && <Text size="sm" style={{ whiteSpace: "nowrap" }}>Keeper {!m.online ? (m.keeper === false ? "не на связи" : "—") : k ? `сборка ${k.build}` : keeper.error ? "не отвечает" : "…"}</Text>}
      {m.os && <Text size="sm" className="muted" style={{ whiteSpace: "nowrap" }}>{m.os}</Text>}
      {fire > 0 && <Badge color="red" variant="light" w="fit-content">пожар: {nSessions(fire)} ждут на точках архива</Badge>}
      <Group gap={4} className="grow">{here.map((s) => <Badge key={s.callsign} size="sm" variant="default" className="mono" component="button" type="button" style={{ cursor: "pointer" }} onClick={() => go(`/work/${s.callsign}`)}>{s.spec.name}</Badge>)}</Group>
      <Group gap={6} wrap="nowrap">
        {!scripts && <Button size="compact-xs" variant="default" disabled={!m.online} onClick={() => go(newPath({ machine: m.name }))}>Новая сессия</Button>}
        <Button size="compact-xs" variant="subtle" onClick={() => go(`/machine/${m.name}`)}>{m.online ? "Подробнее" : "Что известно"}</Button>
      </Group>
    </div>
  );
}

export function Machines() {
  const machines = useFleet((f) => f.machines);
  const [add, setAdd] = useState(false);
  return (
    <Stack>
      <Group justify="space-between"><Button w="fit-content" size="xs" onClick={() => setAdd(true)}>Добавить машину</Button><Text size="sm">Заказано за месяц: <b>$6,90</b> из $50</Text></Group>
      <div className="rows">{Object.values(machines).filter((m) => m.hired?.what !== "place").sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)).map((m) => <MachineCard key={m.name} m={m} />)}</div>
      <Places list={Object.values(machines).filter((m) => m.hired?.what === "place")} />
      <Page name="add" opened={add} onClose={() => setAdd(false)} title="Добавить машину"><AddMachine onClose={() => setAdd(false)} /></Page>
    </Stack>
  );
}
