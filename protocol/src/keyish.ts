// Ключ в словах человека: токен, пароль или закрытый ключ, вставленный в сообщение или в тикет. И то и другое читают сессии, история и провайдер модели,
// поэтому ключ уходит в сейф раньше, чем слова куда-то лягут, а на его месте стоит имя. Правило одно — Host для разговора, службам для досок; судит о виде
// слова и смотрит только слова людей: слова сессий полны хэшей и номеров.

/** Известные начала: вид, что это словами и переменная, в которой ключ ждёт программа, — по ней сейф даёт имя. Короткое начало, как у кода входа Google, названо с длиной: иначе им станет дата или путь. */
const KINDS: Array<[start: string, about: string, name: string]> = [
  ["cf(?:ut|at|k)_", "Ключ Cloudflare", "CLOUDFLARE_API_TOKEN"], ["sk-ant-", "Ключ Anthropic", "ANTHROPIC_API_KEY"], ["sk-or-", "Ключ OpenRouter", "OPENROUTER_API_KEY"],
  ["sk-kimi-", "Ключ Kimi", "KIMI_API_KEY"], ["sk-(?:proj|svcacct|admin)-", "Ключ OpenAI", "OPENAI_API_KEY"], ["[rs]k_(?:live|test)_", "Ключ Stripe", "STRIPE_API_KEY"], ["gh[pousr]_|github_pat_", "Токен GitHub", "GH_TOKEN"],
  ["AKIA", "Ключ AWS", "AWS_ACCESS_KEY_ID"], ["AIza", "Ключ Google", "GOOGLE_API_KEY"], ["GOCSPX-", "Секрет приложения Google", "GOOGLE_CLIENT_SECRET"],
  ["1//0", "Долгий токен Google", "GOOGLE_REFRESH_TOKEN"], ["ya29\\.", "Токен Google", "GOOGLE_ACCESS_TOKEN"], ["4/[01]A[\\w-]{40}", "Код входа Google", "GOOGLE_AUTH_CODE"], ["xox[abprs]-", "Токен Slack", "SLACK_TOKEN"],
];
/** Значение параметра адреса, который сам назвал себя ключом: адрес возврата после входа несёт код в code. */
const PARAM = "(?<=[?&#](?:code|secret|password|(?:access_|refresh_|id_|auth_)?token|(?:api_?)?key)=)[^\\s&#]{20,}";
/** Виден сам по себе: закрытый ключ целиком; слово с известным началом — и внутри адреса; параметр с говорящим именем. */
const PLAIN = new RegExp(`(?<pem>-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?!-----)[\\s\\S])+-----END [A-Z ]*PRIVATE KEY-----)|(?<!\\w)(?<known>(?:${KINDS.map(([start]) => start).join("|")})[\\w.-]{11,}\\w)|(?<param>${PARAM})`, "g");
/** Прочее длинное слово судят по виду: строчные, заглавные и не меньше четырёх цифр. «#» — у кода входа, он из двух частей. Имя файла, отпечаток с
 *  названным видом и открытый ключ SSH — не секреты; ключ из одних строчных и цифр от номера коммита не отличить; длиннее двух тысяч — данные. */
const WORD = /(?<![\w+.#-])\w[\w+.#-]{38,1998}\w={0,2}(?![\w+#=-]|\.\w)/g;
const secret = (word: string): boolean =>
  /[a-z]/.test(word) && /[A-Z]/.test(word) && (word.match(/\d/g)?.length ?? 0) > 3 && !/\.[A-Za-z]\w{0,4}$/.test(word) && !/^(sha\d+-|AAAA[A-Z])/.test(word);
/** Строка из одного длинного слова. Три таких подряд — блок base64: сертификат, картинка, вывод команды, — а не ключи. */
const SOLID = /^[ \t]*\S{40,}[ \t\r]*$/, BLOCK = 3;

export type Key = { value: string; about: string; name: string };
/** Слова строки, где на месте каждого ключа стоит то, чем его назвали. Проход один: вставленная картинка в сотни тысяч знаков никого не держит. */
function cleaned(text: string, named: (key: Key) => string): string {
  const lines = text.replace(PLAIN, (...a) => {
    const { pem, known, param } = a.at(-1) as Record<string, string | undefined>;
    if (pem) return named({ value: pem, about: "Закрытый ключ", name: "PRIVATE_KEY" });
    if (param) return named({ value: param, about: "Ключ из адреса", name: "SECRET" });
    const [, about, name] = KINDS.find(([start]) => new RegExp(`^(?:${start})`).test(known!))!;
    return named({ value: known!, about, name });
  }).split("\n");
  for (let from = 0, to; from < lines.length; from = to) {
    for (to = from; to < lines.length && SOLID.test(lines[to]!);) to++;
    if (to - from >= BLOCK) continue;
    to = Math.max(to, from + 1);
    // слово вплотную к «/», «\» или «@» — часть адреса, пути или почты
    for (let n = from; n < to; n++) lines[n] = lines[n]!.replace(/\S{40,}/g, (whole) => (/[\\/@]/.test(whole) ? whole : whole.replace(WORD, (word) => (secret(word) ? named({ value: word, about: "Ключ", name: "SECRET" }) : word))));
  }
  return lines.join("\n");
}
/** То же со всеми словами ответа: он — строка, список выбранного или запись по вопросам. Имена полей — слова самих вопросов, их не трогают. */
export function unkeyed<T>(said: T, named: (key: Key) => string): T {
  if (typeof said === "string") return cleaned(said, named) as T;
  if (Array.isArray(said)) return said.map((x) => unkeyed(x, named)) as T;
  if (!said || typeof said !== "object") return said;
  return Object.fromEntries(Object.entries(said).map(([k, v]) => [k, unkeyed(v, named)])) as T;
}

/** Ключи из слов человека — в сейф, на их местах — имена. put кладёт ключ и отвечает его именем; без ключа её не зовут. */
export async function sealed<T>(said: T, put: (key: Key) => Promise<string>): Promise<T> {
  const keys = new Map<string, Key>(), names = new Map<string, string>();
  unkeyed(said, (key) => (keys.set(key.value, key), ""));
  for (const key of keys.values()) names.set(key.value, await put(key));
  return names.size ? unkeyed(said, ({ value }) => `[ключ — в сейфе: ${names.get(value)}]`) : said;
}
