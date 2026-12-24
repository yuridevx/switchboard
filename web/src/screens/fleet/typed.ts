// Виды аккаунтов, чей токен человек вводит на странице: чем аккаунт назван и где взять токен.
import type { AccountKind, LOGIN } from "@sb/protocol";

/** Вид, у которого значение ключа — сам секрет, а не вход. */
export type TypedKind = { [K in AccountKind]: (typeof LOGIN)[K] extends false ? K : never }[AccountKind];

export const TYPED: Record<TypedKind, { name: string; fits: RegExp; /** где взять токен: команда или страница провайдера (link) */ from: string; link?: true; starts: string }> = {
  claude: { name: "почта", fits: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, from: "claude setup-token", starts: "sk-ant-oat01-…" },
  kimi: { name: "имя", fits: /^[\w.+@-]*\w$/, from: "https://www.kimi.ai/code/console", link: true, starts: "sk-kimi-…" },
};
