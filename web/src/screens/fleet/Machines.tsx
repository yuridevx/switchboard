// «Флот → Машины»: машины строками и приглашение новой машины с командой установки.
import { buildsKeeper, buildsList, hireGet, type HireKeep, type HireOrder, invite, keeperState, lateHost, type MachineKind, type MachineRow, nameOfRow, partIn, type SessionRow } from "@sb/protocol";
import { Badge, Button, CopyButton, Group, SegmentedControl, Stack, Text } from "@mantine/core";
import { Page } from "../../lib/Page.tsx";
import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { act, fleetBase, sayError } from "../../api.ts";
import { personWord, useCall } from "../../common.tsx";
import { newPath } from "../../shell/NewSession.tsx";
import { ago, nSessions, usd } from "../../lib/time.ts";
import { hostDown, isPlace, keeperOn, machineOfCall, type Power, powerOf, useFleet } from "../../store/fleet.ts";
import { NameInput, okName } from "../../lib/names.tsx";
import type { Catalog, Keeper } from "../../lib/roll.ts";

const HOST_WORD: Record<Keeper["parts"][number]["state"], string> = { ready: "работает", none: "остановлен", failed: "сбой", installing: "обновляется", started: "обновляется", stopping: "обновляется" };
/** Host и Keeper машины словами: от её службы — read; служба не на связи — последнее известное. */
export const hostWord = (m: MachineRow, k?: Keeper) => {
  const host = partIn(k, "host");
  return host ? `сборка ${host.build} · ${HOST_WORD[host.state]}${host.why ? `: ${host.why}` : ""}` : `сборка ${m.build ?? "—"}`;
};
export const keeperWord = (m: MachineRow, read: { data?: Keeper; error: unknown }) => (!keeperOn(m) ? (m.keeper === false ? "не на связи" : "—") : read.data ? `сборка ${read.data.build}` : read.error ? "не отвечает" : "…");

export type MachineOs = "windows" | "linux" | "darwin";
const OS_WORD: Record<MachineOs, string> = { windows: "Windows", linux: "Linux", darwin: "macOS" };
/** Система машины по тому, как она себя назвала: Host — «win32», Keeper — «windows amd64». */
const osOf = (os = ""): MachineOs | undefined => (/^win/i.test(os) ? "windows" : (["linux", "darwin"] as const).find((x) => os.startsWith(x)));
export const osWord = (os?: string): string => { const known = osOf(os); return known ? OS_WORD[known] : os ?? "—"; };
const OS_FILE: Record<MachineOs, string> = { windows: "keeper-windows-amd64.exe", linux: "keeper-linux-amd64", darwin: "keeper-darwin-arm64" };
/** Слово вида машины в строке списка и на её странице. */
export const KIND_WORD: Record<MachineKind, string> = { scripts: "для скриптов", hired: "заказанная" };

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

/** Приглашение машины с командой установки. again — машина уже во флоте, а компьютера больше нет: новый встаёт под её именем, того же вида: спрашивать о них нечего. */
export function AddMachine({ again, onClose }: { again?: MachineRow; onClose: () => void }) {
  const [name, setName] = useState(again?.name ?? "");
  const [made, setMade] = useState("");
  const [kind, setKind] = useState<"host" | MachineKind>(again?.kind ?? "host");
  const [os, setOs] = useState<MachineOs>(osOf(again?.os) ?? "windows");
  const base = fleetBase || "https://fleet.example.com";
  // ссылка на файл Keeper сборки флота: есть — команда скачивает его сама, нет — файл кладут руками
  const link = useCall(buildsKeeper, made ? { os } : null);
  const cmd = installCommand(os, base, made, link.data);
  const where = os === "windows" ? " в PowerShell от администратора" : os === "darwin" ? " в Терминале" : "";
  return (
    <Stack gap="sm">
      {!again && <NameInput label="Имя машины" placeholder="laptop" value={name} onName={setName} disabled={!!made} autoFocus />}
      {/* вид несёт приглашение: после выдачи он не меняется. Host под macOS не собирается — macOS бывает только машиной для скриптов */}
      {!again && <SegmentedControl value={kind} disabled={!!made} onChange={(v) => { setKind(v); if (v === "host" && os === "darwin") setOs("linux"); }}
        data={[{ value: "host", label: "С сессиями" }, { value: "scripts", label: "Для скриптов" }]} aria-label="Вид машины" />}
      <SegmentedControl value={os} onChange={(v) => setOs(v)}
        data={(["windows", "linux", "darwin"] as const).map((value) => ({ value, label: OS_WORD[value], disabled: value === "darwin" && kind !== "scripts" }))} aria-label="Система машины" />
      {!made ? (
        <Button disabled={!okName(name)} onClick={async () => { const r = await act(invite, { addr: "@" + name, ...(again ? { again: true } : kind === "scripts" ? { kind } : {}) }); if (r) setMade(r.invite); }}>Выдать приглашение</Button>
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

/** Имя в строке — ссылкой на её страницу. */
const NameLink = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <Text fw={600} className="trunc" component="button" type="button" style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: "inherit", textDecoration: "underline dotted", textUnderlineOffset: 3 }} onClick={onClick}>{children}</Text>;

/** Сессии машины в её строке: до пяти — именами; больше — числом, список стоит на её странице. */
function Here({ machine, sessions }: { machine: string; sessions: SessionRow[] }) {
  const go = useNavigate();
  const chip = (key: string, word: string, to: string) => <Badge key={key} size="sm" variant="default" className="mono" component="button" type="button" style={{ cursor: "pointer" }} onClick={() => go(to)}>{word}</Badge>;
  return <Group gap={4} className="grow">{sessions.length > 5 ? chip("all", nSessions(sessions.length), `/machine/${machine}`) : sessions.map((s) => chip(s.callsign, s.spec.name, `/work/${s.callsign}`))}</Group>;
}

function MachineCard({ m }: { m: MachineRow }) {
  const go = useNavigate();
  const sessions = useFleet((f) => f.sessions);
  const tended = keeperOn(m), down = hostDown(m);
  const keeper = useCall(keeperState, tended ? { to: ".keeper@" + m.name } : null);
  const here = Object.values(sessions).filter((s) => machineOfCall(s.callsign) === m.name);
  const scripts = m.kind === "scripts", late = lateHost(m, useCall(buildsList, { full: true }, { quiet: true }).data as Catalog | undefined);
  return (
    <div className={`card mline${m.online ? "" : " off"}`}>
      <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: "0 1 190px" }}>
        <span className={`lamp ${m.online ? "idle" : "off"}`} style={{ marginTop: 0 }} />
        <NameLink onClick={() => go(`/machine/${m.name}`)}>{m.name}</NameLink>
      </Group>
      {!m.online && <Text size="sm" c="red" style={{ whiteSpace: "nowrap" }}>{down ? "Host не на связи" : "без связи"} {ago(m.since)}</Text>}
      {late && <Text size="sm" c="orange" style={{ overflowWrap: "anywhere" }}>{late}</Text>}
      <Text size="sm" className="muted" style={{ whiteSpace: "nowrap" }}>{personWord(m.owner)}</Text>
      {m.kind && <Badge size="sm" variant="light" color="gray" style={{ flex: "none" }}>{KIND_WORD[m.kind]}</Badge>}
      {!scripts && <Text size="sm" style={{ overflowWrap: "anywhere" }}>Host {hostWord(m, keeper.data)}</Text>}
      <Text size="sm" style={{ whiteSpace: "nowrap" }}>Keeper {keeperWord(m, keeper)}</Text>
      {m.os && <Text size="sm" className="muted" style={{ whiteSpace: "nowrap" }}>{osWord(m.os)}</Text>}
      <Here machine={m.name} sessions={here} />
      <Group gap={6} wrap="nowrap">
        {!scripts && <Button size="compact-xs" variant="default" disabled={!m.online} onClick={() => go(newPath({ machine: m.name }))}>Новая сессия</Button>}
        <Button size="compact-xs" variant="subtle" onClick={() => go(`/machine/${m.name}`)}>{tended ? "Подробнее" : "Что известно"}</Button>
      </Group>
    </div>
  );
}

const KEEP: Record<HireKeep, string> = { always: "держать всегда", sessions: "под задачу", work: "пока есть работа" };
/** Заказ отдельного места: заказанное — всегда вида hired. */
const placed = (o: HireOrder) => isPlace({ name: o.name, kind: "hired" });

/** Лампа заказанного компьютера, до которого не достать. */
export const POWER_LAMP: Record<Power["state"], string> = { failed: "failed", gone: "failed", rising: "starting", asleep: "rest" };
/** Заказанный компьютер: у кого, сколько держать, цена часа и трата за месяц. Без связи он спит или встаёт — это не беда. */
function OrderRow({ o, price }: { o: HireOrder; price: number }) {
  const go = useNavigate(), sessions = useFleet((f) => f.sessions), m = useFleet((f) => f.machines[o.name]);
  const here = Object.values(sessions).filter((s) => machineOfCall(s.callsign) === o.name), place = placed(o), power = powerOf(o, !!m?.online, !!here.length), gone = power?.state === "gone";
  return (
    <div className="card mline" data-order={o.name} data-state={o.state}>
      <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: "0 1 190px" }}>
        <span className={`lamp ${power ? POWER_LAMP[power.state] : "idle"}`} style={{ marginTop: 0 }} />
        <NameLink onClick={() => go(place && here[0] ? `/work/${here[0].callsign}` : `/machine/${o.name}`)}>{place && here[0] ? nameOfRow(here[0]) : o.name}</NameLink>
      </Group>
      {power?.why && <Text size="sm" c="red" style={{ overflowWrap: "anywhere" }}>{power.word}: {power.why}</Text>}
      {power && !power.why && <Text size="sm" c={gone ? "red" : undefined} style={{ whiteSpace: "nowrap" }}>{power.word}{gone ? ` ${ago(m?.since ?? o.since)}` : ""}</Text>}
      <Text size="sm" className="muted" style={{ whiteSpace: "nowrap" }}>{o.driver} · {o.size}{place ? "" : ` · ${KEEP[o.keep]}`}</Text>
      <Text size="sm" style={{ whiteSpace: "nowrap" }}>{price ? <>{usd(price)} в час · <b>{usd(o.spent)}</b></> : "бесплатно"}</Text>
      {!power?.why && o.why && <Text size="sm" className="muted" style={{ overflowWrap: "anywhere" }}>{o.why}</Text>}
      {place ? <div className="grow" /> : <Here machine={o.name} sessions={here} />}
      {!place && <Button size="compact-xs" variant="default" onClick={() => go(newPath({ machine: o.name }))}>Новая сессия</Button>}
    </div>
  );
}
/** Заказанное: сначала машины с именем, под ними отдельные места; трата месяца — в заголовке. */
function Orders() {
  const { data } = useCall(hireGet, {});
  // последнее место ушло само, а деньги месяца потрачены: счёт остаётся
  if (!data || (!data.orders.length && !data.spent)) return null;
  const price = (o: HireOrder) => data.drivers.find((d) => d.name === o.driver)?.sizes[o.size]?.price ?? 0;
  return (
    <>
      <Group justify="space-between" mt="sm"><Text fw={600}>Заказанные</Text><Text size="sm">за месяц <b>{usd(data.spent)}</b>{data.limit !== undefined && ` из ${usd(data.limit)}`}</Text></Group>
      {data.orders.length > 0 && <div className="rows">{[...data.orders].sort((a, b) => Number(placed(a)) - Number(placed(b)) || a.name.localeCompare(b.name)).map((o) => <OrderRow key={o.name} o={o} price={price(o)} />)}</div>}
    </>
  );
}

export function Machines() {
  const machines = useFleet((f) => f.machines);
  const [add, setAdd] = useState(false);
  return (
    <Stack>
      <Button w="fit-content" size="xs" onClick={() => setAdd(true)}>Добавить машину</Button>
      <div className="rows">{Object.values(machines).filter((m) => m.kind !== "hired").sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)).map((m) => <MachineCard key={m.name} m={m} />)}</div>
      <Orders />
      <Page name="add" opened={add} onClose={() => setAdd(false)} title="Добавить машину"><AddMachine onClose={() => setAdd(false)} /></Page>
    </Stack>
  );
}
