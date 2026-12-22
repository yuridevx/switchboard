// «Настройки»: GitHub, имена сессий и машин, это устройство.
import { githubApp, githubSetup, parsePass, peopleList, reposGet, reposSet, whoami } from "@sb/protocol";
import { Badge, Button, Checkbox, Group, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { act, isMock, keyStore } from "../../api.ts";
import { confirmDanger, Failed, personWord, useCall } from "../../common.tsx";
import { confirmWipe } from "../../shell/Gate.tsx";
import { nameIn } from "../../lib/names.tsx";
import { useFleet } from "../../store/fleet.ts";
import { ThisDevicePush } from "./Alerts.tsx";

/** Куда GitHub вернёт человека после создания приложения: эта же страница, экран «GitHub». */
export const githubReturn = (at: { origin: string; pathname: string } = location) => `${at.origin}${at.pathname}?open=settings/github`;

/** Поля запроса формы нового приложения: куда GitHub вернёт человека, организация-владелец (пусто — личный аккаунт) и слово замены. */
export const setupAsk = (org: string, replace: boolean, at?: { origin: string; pathname: string }) => ({ redirect: githubReturn(at), ...(org.trim() ? { org: org.trim() } : {}), ...(replace ? { replace: true } : {}) });

/** Создание приложения GitHub идёт формой браузера: служба отдаёт адрес и манифест. */
function submitForm(form: { action: string; manifest: unknown }) {
  const f = document.createElement("form");
  f.method = "post";
  f.action = form.action;
  const i = document.createElement("input");
  i.type = "hidden";
  i.name = "manifest";
  i.value = JSON.stringify(form.manifest);
  f.appendChild(i);
  document.body.appendChild(f);
  f.submit();
}

/** Репозитории флота: из отмеченных берутся память и определения проектов, и только к ним машины получают токен. open — репозитории, к которым
 *  допущено приложение. */
function Repos({ open, admin }: { open: string[]; admin: boolean }) {
  const q = useCall(reposGet, {});
  const people = useCall(peopleList, {});
  if (q.error) return <Failed error={q.error} retry={q.refetch} />;
  if (!q.data) return null;
  const on = q.data.repos, all = [...new Set([...open, ...on])].sort();
  if (!all.length) return <Text size="sm" className="muted">Репозиториев пока нет</Text>;
  if (!admin) return <Group gap={6}>{on.map((r) => <Badge key={r} variant="default" className="mono">{r}</Badge>)}</Group>;
  // список меняется целиком: берётся нынешний, а не показанный — две отметки подряд не затрут друг друга
  const save = async (change: (now: string[]) => string[]) => { const now = await act(reposGet, {}); if (now) await act(reposSet, { repos: change(now.repos) }, "Список сохранён"); };
  const pick = (repo: string, yes: boolean) => {
    if (yes) return void save((now) => [...now, repo]);
    const use = (people.data?.projects ?? []).filter((p) => p.repo === repo || p.repo?.startsWith(`${repo}/`)).map((p) => p.name);
    confirmDanger({ title: `Убрать репозиторий ${repo}?`, confirm: "Убрать", body: use.length ? `Без памяти и определения останутся проекты: ${use.join(", ")}.` : "Проектов в нём нет.", onConfirm: () => save((now) => now.filter((x) => x !== repo)) });
  };
  return (
    <Stack gap={6} role="group" aria-label="Репозитории флота">
      {all.map((r) => <Checkbox key={r} label={<span className="mono">{r}</span>} description={open.includes(r) ? undefined : "у приложения нет доступа"} checked={on.includes(r)} onChange={(e) => pick(r, e.currentTarget.checked)} />)}
    </Stack>
  );
}

export function GitHub() {
  const admin = useFleet((f) => !!f.you?.admin);
  const app = useCall(githubApp, {});
  const [org, setOrg] = useState("");
  const done = useRef(false);
  // возврат с GitHub: в адресе код нового приложения — служба меняет его на ключи приложения
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const code = q.get("code");
    if (!code || done.current) return;
    done.current = true;
    q.delete("code");
    q.delete("state");
    history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
    void act(githubSetup, { code }, "Приложение GitHub сохранено");
  }, []);
  if (app.error) return <Failed error={app.error} retry={app.refetch} />;
  const create = async (replace: boolean) => {
    const r = await act(githubSetup, setupAsk(org, replace));
    if (r?.form) submitForm(r.form);
    else if (r?.url) window.open(r.url, "_blank");
  };
  // владельца нового приложения называет человек — и при создании, и при замене: приложение может жить в личном аккаунте, а стоять на организации
  const orgField = <TextInput label="Организация" placeholder="пусто — в вашем аккаунте" className="mono" value={org} onChange={(e) => setOrg(e.currentTarget.value)} w={260} />;
  return (
    <Stack>
      {app.data?.installed ? (
        <div className="card">
          <Text>Приложение <a href={app.data.url} target="_blank" rel="noreferrer">{app.data.name}</a> установлено.</Text>
          <Repos open={app.data.repos ?? []} admin={admin} />
          <Group>
            {app.data.url && <Button component="a" href={`${app.data.url}/installations/new`} target="_blank" rel="noreferrer" size="xs" variant="default">Доступ на GitHub</Button>}
          </Group>
          {admin && (
            <Group align="end" gap="sm">
              {orgField}
              <Button variant="subtle" color="red" onClick={() => confirmDanger({ title: "Заменить приложение GitHub?", body: "Прежнее приложение перестанет выдавать токены: память и определения проектов не обновятся, пока новое не получит доступ к репозиториям.", confirm: "Заменить", onConfirm: () => create(true) })}>Заменить приложение</Button>
            </Group>
          )}
        </div>
      ) : app.data?.name ? (
        <div className="card">
          <Text>Приложение <b>{app.data.name}</b> создано, но не установлено ни в один репозиторий.</Text>
          {app.data.url && <Button component="a" href={`${app.data.url}/installations/new`} target="_blank" rel="noreferrer" w="fit-content">Дать доступ к репозиториям</Button>}
        </div>
      ) : (
        <div className="card">
          <Text>Приложение GitHub даёт машинам токены на репозитории проектов.</Text>
          {admin ? (
            <Group align="end" gap="sm">
              {orgField}
              <Button onClick={() => void create(false)}>Создать приложение GitHub</Button>
            </Group>
          ) : <Text size="sm">Создать его может админ флота.</Text>}
        </div>
      )}
    </Stack>
  );
}

/** Это устройство: кто оно во флоте, его пропуск, уведомления, стирание данных. */
export function Device() {
  const you = useFleet((f) => f.you);
  const me = useCall(whoami, {});
  const kid = isMock ? "k1a2b3" : parsePass(keyStore.get())?.kid ?? "—";
  return (
    <Stack>
      <div className="card">
        <dl className="kv" style={{ maxWidth: 420 }}>
          <dt>Устройство</dt><dd className="mono">{nameIn(you?.addr ?? "")}</dd>
          <dt>Человек</dt><dd>{personWord(you?.person ?? "")}{you?.admin ? " · админ флота" : ""}</dd>
          <dt>Флот</dt><dd className="mono">{me.data?.fleet ?? "…"}</dd>
          <dt>Номер пропуска</dt><dd className="mono">{kid}</dd>
        </dl>
      </div>
      <ThisDevicePush />
      <div className="card">
        <Text fw={600}>Данные на устройстве</Text>
        <Text size="sm">Пропуск, вид списков, свёрнутые проекты и подписка на уведомления.</Text>
        <Button size="xs" variant="default" color="red" w="fit-content" onClick={confirmWipe}>Стереть данные</Button>
      </div>
    </Stack>
  );
}
