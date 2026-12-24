// Ключ в словах человека: токен, пароль или закрытый ключ, вставленный в сообщение. Разговор читают другие сессии, история и провайдер модели, поэтому
// ключ уходит в сейф раньше, чем слова лягут в разговор, а на его месте стоит имя. Правило судит о виде слова и смотрит только слова людей: сообщения
// сессий полны хэшей и номеров.

/** Известные начала: вид, что это словами и переменная, в которой ключ ждёт программа, — по ней сейф даёт имя. */
const KINDS: Array<[start: string, about: string, name: string]> = [
  ["cf(?:ut|at|k)_", "Ключ Cloudflare", "CLOUDFLARE_API_TOKEN"], ["sk-ant-", "Ключ Anthropic", "ANTHROPIC_API_KEY"], ["sk-or-", "Ключ OpenRouter", "OPENROUTER_API_KEY"],
  ["sk-(?:proj|svcacct|admin)-", "Ключ OpenAI", "OPENAI_API_KEY"], ["[rs]k_(?:live|test)_", "Ключ Stripe", "STRIPE_API_KEY"], ["gh[pousr]_|github_pat_", "Токен GitHub", "GH_TOKEN"],
  ["AKIA", "Ключ AWS", "AWS_ACCESS_KEY_ID"], ["AIza", "Ключ Google", "GOOGLE_API_KEY"], ["GOCSPX-", "Секрет приложения Google", "GOOGLE_CLIENT_SECRET"],
  ["1//0", "Долгий токен Google", "GOOGLE_REFRESH_TOKEN"], ["ya29\\.", "Токен Google", "GOOGLE_ACCESS_TOKEN"], ["xox[abprs]-", "Токен Slack", "SLACK_TOKEN"],
];
const PEM = "-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]+?-----END [A-Z ]*PRIVATE KEY-----";
/** Значение параметра адреса, который сам назвал себя ключом: адрес возврата после входа несёт код в code. */
const PARAM = "(?<=[?&#](?:code|secret|password|(?:access_|refresh_|id_|auth_)?token|(?:api_?)?key)=)[^\\s&#]{20,}";
/** Закрытый ключ целиком; слово с известным началом — и внутри адреса; прочее длинное слово: его судит long(). «#» — у кода входа, он из двух частей. */
const FOUND = new RegExp(`(?<pem>${PEM})|(?<!\\w)(?<known>(?:${KINDS.map(([start]) => start).join("|")})[\\w.-]{11,}\\w)|(?<param>${PARAM})|(?<![\\w+.#-])(?<long>\\w[\\w+.#-]{39,}={0,2})(?![\\w+])`, "g");
/** Длинное слово без известного начала похоже на ключ: строчные, заглавные и не меньше четырёх цифр. Адрес, путь, имя файла, отпечаток с названным
 *  видом и открытый ключ SSH — не секреты; ключ из одних строчных и цифр от номера коммита не отличить. around — слово с тем, что стоит вплотную. */
const long = (word: string, around: string): boolean =>
  /[a-z]/.test(word) && /[A-Z]/.test(word) && (word.match(/\d/g)?.length ?? 0) > 3 && !/[\\/@]/.test(around) && !/\.[A-Za-z]\w{0,4}$/.test(word) && !/^(sha\d+-|AAAA[A-Z])/.test(word);

export type Key = { value: string; about: string; name: string };
const keyOf = (g: Record<string, string | undefined>, at: number, text: string): Key | undefined => {
  if (g.pem) return { value: g.pem, about: "Закрытый ключ", name: "PRIVATE_KEY" };
  if (g.known) { const [, about, name] = KINDS.find(([start]) => new RegExp(`^(?:${start})`).test(g.known!))!; return { value: g.known, about, name }; }
  if (g.param) return { value: g.param, about: "Ключ из адреса", name: "SECRET" };
  const word = g.long!, around = /\S*$/.exec(text.slice(0, at))![0] + word + /^\S*/.exec(text.slice(at + word.length))![0];
  return long(word, around) ? { value: word, about: "Ключ", name: "SECRET" } : undefined;
};
/** Слова, где на месте каждого ключа стоит то, чем его назвали. */
export const unkeyed = (text: string, named: (key: Key) => string): string =>
  text.replace(FOUND, (word: string, ...a: unknown[]) => { const key = keyOf(a.at(-1) as Record<string, string>, a.at(-3) as number, text); return key ? named(key) : word; });

/** Ключи из слов человека — в сейф, на их местах — имена. put кладёт ключ и отвечает его именем; без ключа её не зовут. */
export async function sealed(text: string, put: (key: Key) => Promise<string>): Promise<string> {
  const keys = new Map<string, Key>(), names = new Map<string, string>();
  unkeyed(text, (key) => (keys.set(key.value, key), ""));
  for (const key of keys.values()) names.set(key.value, await put(key));
  return names.size ? unkeyed(text, ({ value }) => `[ключ — в сейфе: ${names.get(value)}]`) : text;
}
