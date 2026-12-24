// Полоса «Включить уведомления»: видна, пока на устройстве их можно включить и человек её не скрыл. Состояние проверяется при открытии.
import { parsePass } from "@sb/protocol";
import { Button, CloseButton } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, isMock, keyStore, sayError, sayRefused, unrefused } from "../api.ts";
import { useLocal } from "../lib/local.ts";
import { enablePush, pushState, renewPush, type PushState } from "../lib/push.ts";
import { Bar } from "./FailedBar.tsx";

export const PUSH_WORD: Record<PushState, string> = {
  on: "Уведомления включены на этом устройстве",
  off: "Уведомления на этом устройстве выключены",
  denied: "Браузер запретил уведомления: разрешите их в настройках сайта",
  unsupported: "Этот браузер не умеет уведомления",
  install: "На iPhone уведомления работают из приложения на экране «Домой»",
};

/** Включить уведомления и сказать итог. Общая кнопка полосы и настроек. */
export async function turnOnPush(): Promise<PushState> {
  try {
    const s = await enablePush(api);
    s === "on" ? unrefused("push") : sayRefused(PUSH_WORD[s], "push");
    return s;
  } catch (e) {
    sayRefused(`Уведомления не включились: ${sayError(e)}`, "push");
    return "off";
  }
}

export function PushBar() {
  const [state, setState] = useState<PushState | null>(null);
  const [hidden, setHidden] = useLocal("pushBarHidden", false);
  useEffect(() => {
    if (isMock) return;
    void pushState().then(setState);
    // сверка может вернуть подписку устройству, оставшемуся без неё, — состояние после неё читается заново
    void renewPush(api, parsePass(keyStore.get())?.kid ?? "")
      .catch((e) => sayRefused(`Уведомления этого устройства не записаны: ${sayError(e)}`))
      .then(pushState).then(setState);
  }, []);
  if (state !== "off" || hidden) return null;
  return (
    <Bar text={PUSH_WORD.off}>
      <Button size="compact-xs" data-use="tap:push" onClick={async () => setState(await turnOnPush())}>Включить</Button>
      <CloseButton size="sm" aria-label="Скрыть" onClick={() => setHidden(true)} />
    </Bar>
  );
}
