// «Настройки → Уведомления»: пуши на этом устройстве, бот Telegram флота, привязка своего чата, список устройств.
import { parsePass, passes, reachBot, reachDevices, reachRemove, reachTelegram, revoke, type DeviceRow } from "@sb/protocol";
import { ActionIcon, Badge, Button, CopyButton, Group, PasswordInput, Stack, Text } from "@mantine/core";
import { Page } from "../../shell/Page.tsx";
import { IconTrash } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { notifications } from "@mantine/notifications";
import { act, keyStore, sayError } from "../../api.ts";
import { confirmDanger, Failed, useCall } from "../../common.tsx";
import { disablePush, myPushDevices, pushState, type PushState } from "../../lib/push.ts";
import { ago } from "../../lib/time.ts";
import { PUSH_WORD, turnOnPush } from "../../shell/PushBar.tsx";
import { useFleet } from "../../store/fleet.ts";

/** Выключить пуши этого устройства: сначала записи у службы, потом подписка браузера. Служба отказала — подписка остаётся,
 *  и устройство по-прежнему включено целиком; иначе запись без подписки страница при следующем открытии сочла бы сорванной
 *  переподпиской и подписала бы устройство снова. mine — записи этого устройства. */
async function turnOffPush(mine: DeviceRow[], done?: string): Promise<void> {
  for (const d of mine) if (!(await act(reachRemove, { device: d.id }, done))) return;
  await disablePush().catch((e) => notifications.show({ title: "Подписка браузера не снята", message: sayError(e), color: "red", autoClose: 7000 }));
}

/** Пуши на этом устройстве: состояние словами и одна кнопка. */
function ThisDevicePush() {
  const list = useCall(reachDevices, {});
  const [state, setState] = useState<PushState | null>(null);
  // состояние читается у браузера заново с каждым новым списком устройств: подписку этого браузера снимает и «Убрать» в списке
  useEffect(() => void pushState().then(setState), [list.dataUpdatedAt]);
  const kid = parsePass(keyStore.get())?.kid ?? "";
  const off = async () => {
    await turnOffPush(myPushDevices(list.data?.devices ?? [], kid));
    setState(await pushState());
  };
  return (
    <div className="card">
      <Group justify="space-between" wrap="wrap">
        <div style={{ minWidth: 0 }}>
          <Text fw={600}>Это устройство</Text>
          <Text size="sm" c={state === "denied" ? "red" : undefined}>{state ? PUSH_WORD[state] : "Проверяю…"}</Text>
        </div>
        {state === "off" && <Button data-use="tap:push" onClick={async () => setState(await turnOnPush())}>Включить уведомления</Button>}
        {state === "on" && <Button variant="default" onClick={() => void off()}>Выключить</Button>}
      </Group>
    </div>
  );
}

function Telegram() {
  const admin = useFleet((f) => !!f.you?.admin);
  const bot = useCall(reachBot, admin ? {} : null);
  const [token, setToken] = useState("");
  const [tg, setTg] = useState<{ code: string; bot: string } | null>(null);
  return (
    <div className="card">
      <Group justify="space-between" wrap="wrap">
        <div style={{ minWidth: 0 }}>
          <Text fw={600}>Telegram</Text>
          {admin && <Text size="sm">{bot.data?.on ? <>Бот флота — <span className="mono">@{bot.data.bot}</span></> : bot.data ? "Бот флота не подключён" : bot.error ? "Состояние бота неизвестно" : "…"}</Text>}
        </div>
        <Button variant="default" onClick={async () => { const r = await act(reachTelegram, {}); if (r) setTg(r); }}>Привязать свой чат</Button>
      </Group>
      {admin && !bot.data?.on && (
        <Group align="end" gap="xs">
          <PasswordInput label="Токен бота от BotFather" value={token} onChange={(e) => setToken(e.currentTarget.value)} style={{ flex: "1 1 240px" }} />
          <Button disabled={!/^\d+:[\w-]{20,}$/.test(token.trim())} onClick={async () => { if (await act(reachBot, { token: token.trim() }, "Бот подключён")) setToken(""); }}>Подключить бота</Button>
        </Group>
      )}
      {admin && bot.data?.on && (
        <Button size="compact-xs" variant="subtle" color="red" w="fit-content" onClick={() => confirmDanger({ title: `Отключить бота @${bot.data?.bot}?`, body: "Чаты людей перестанут получать вопросы сессий, ответы из Telegram перестанут доходить.", confirm: "Отключить", onConfirm: async () => (await act(reachBot, { token: null }, "Бот отключён")) })}>Отключить бота</Button>
      )}
      <Page name="telegram" opened={!!tg} onClose={() => setTg(null)} title="Привязать чат Telegram">
        {tg && (
          <Stack gap="xs">
            <Text size="sm">Отправьте боту <a href={`https://t.me/${tg.bot}`} target="_blank" rel="noreferrer" className="mono">@{tg.bot}</a> этот код — личным сообщением или в группе с темами. Чат станет вашим устройством: вопросы сессий придут туда, ответы уйдут сессиям.</Text>
            <Group><Text size="xl" fw={700} className="mono">{tg.code}</Text><CopyButton value={tg.code}>{({ copied, copy }) => <Button size="xs" variant="default" onClick={copy}>{copied ? "Скопировано" : "Скопировать"}</Button>}</CopyButton></Group>
          </Stack>
        )}
      </Page>
    </div>
  );
}

export function Alerts() {
  const list = useCall(reachDevices, {});
  const kid = parsePass(keyStore.get())?.kid ?? "";
  const name = (d: DeviceRow) => d.label ?? (d.kind === "webpush" ? "Браузер" : "Чат Telegram");
  /** Убрать запись так, чтобы она не вернулась сама. Запись этого устройства уходит вместе с подпиской браузера. Браузер другого
   *  пропуска записал бы себя снова при следующем открытии страницы — его запись уходит вместе с пропуском, и человек это
   *  подтверждает; пропуска уже нет (отозван, браузер больше не откроется) — запись просто убирается. */
  const remove = async (d: DeviceRow) => {
    if (myPushDevices([d], kid).length) return turnOffPush([d], "Убрано");
    const pass = d.kind === "webpush" && d.kid ? d.kid : null;
    if (pass) {
      const alive = await act(passes, { kind: "device", kids: [pass] });
      if (!alive) return;
      if (alive.passes.some((p) => p.kid === pass)) return confirmDanger({
        title: `Убрать «${name(d)}» вместе с пропуском?`,
        body: "Пока у этого браузера действует пропуск, он записывает себя снова при следующем открытии страницы. Без пропуска он сразу выйдет из флота; вернуть — новой ссылкой. Оставить его во флоте без уведомлений — «Выключить» на нём самом.",
        confirm: "Отозвать пропуск и убрать",
        onConfirm: async () => (await act(revoke, { kid: pass })) && (await act(reachRemove, { device: d.id }, "Убрано")),
      });
    }
    await act(reachRemove, { device: d.id }, "Убрано");
  };
  return (
    <Stack>
      <ThisDevicePush />
      <Telegram />
      <div className="card">
        <Text fw={600}>Куда приходят уведомления</Text>
        {list.error && <Failed error={list.error} retry={list.refetch} />}
        {(list.data?.devices ?? []).map((d) => (
          <div key={d.id} className="line">
            <div className="grow">
              <Group gap={6}><Text size="sm">{name(d)}</Text>{myPushDevices([d], kid).length > 0 && <Badge color="teal">это устройство</Badge>}</Group>
              <Text size="xs" className="muted">{d.kind === "webpush" ? "пуш" : "Telegram"} · {ago(d.at)}</Text>
            </div>
            <ActionIcon variant="subtle" color="red" aria-label={`Убрать: ${d.label ?? d.kind}`} onClick={() => void remove(d)}><IconTrash size={15} /></ActionIcon>
          </div>
        ))}
        {list.data && !list.data.devices.length && <Text size="sm" className="muted">Пока никуда: включите уведомления здесь или привяжите чат</Text>}
      </div>
    </Stack>
  );
}
