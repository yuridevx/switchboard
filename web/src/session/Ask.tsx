// Вопрос сессии человеку — карточками в ленте разговора: варианты кнопками, разрешение, план, форма, ссылка.
// Несколько вопросов — карточка на каждый, все видны сразу и прокручиваются вместе с лентой. Ответ уходит через несколько секунд: до этого его можно отменить.
import { ACTION_WORD, answer, type Ask, type AskAction, askActions, formAnswer, formFields, formReady } from "@sb/protocol";
import { Button, Checkbox, Group, NumberInput, Select, Switch, Text, TextInput } from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import { useState } from "react";
import { notifications } from "@mantine/notifications";
import { act, sayError } from "../api.ts";
import { later, usePending } from "../common.tsx";
import { useFleet } from "../store/fleet.ts";
import { actionAnswer, questionAnswer, questionSaid, questionsOf, seenWord } from "../chat/answers.ts";
import type { Row } from "../chat/fold.ts";
import { Md } from "./Md.tsx";

const KIND: Record<Ask["kind"], string> = { question: "Вопрос", permission: "Разрешение", plan: "План", form: "Форма", url: "Ссылка" };

type Send = (value: unknown, said: string) => void;

/** Набранное в карточке вопроса, пока на него не ответили: ответ, который не дошёл, и уход с экрана его не стирают. Ключ начинается с номера вопроса. */
export const typed = new Map<string, unknown>();
function useTyped<T>(key: string, init: () => T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => (typed.has(key) ? (typed.get(key) as T) : init()));
  return [v, (next) => (typed.set(key, next), set(next))];
}
const forget = (ask: string) => [...typed.keys()].forEach((k) => k.startsWith(ask + ":") && typed.delete(k));

/** Вопросы с вариантами: карточка на вопрос. Один вопрос с одним выбором уходит нажатием варианта; несколько — выбираются на местах и уходят вместе. */
function Questions({ ask, send, head, seen }: { ask: Ask; send: Send; head: string; seen: string }) {
  const qs = questionsOf(ask);
  const [picked, setPicked] = useTyped<string[][]>(ask.id + ":picked", () => qs.map(() => []));
  const [own, setOwn] = useTyped<string[]>(ask.id + ":own", () => qs.map(() => ""));
  const one = qs.length === 1;
  const all = picked.map((p, i) => [...p, ...(own[i].trim() ? [own[i].trim()] : [])]);
  const answered = all.filter((a) => a.length).length;
  const finish = (a: string[][] = all) => send(questionAnswer(qs, a), questionSaid(a));
  const put = (i: number, list: string[]) => setPicked(picked.map((p, j) => (j === i ? list : p)));
  return (
    <>
      {qs.map((q, i) => {
        const mine = picked[i] ?? [];
        const done = all[i].length > 0;
        return (
          <div key={i} className="askcard" data-ask={ask.id} data-open={done ? undefined : ""} role="group" aria-label={one ? head : `Вопрос ${i + 1} из ${qs.length}`}>
            <Text size="xs" fw={600}>{one ? head : `Вопрос ${i + 1} из ${qs.length}${q.header ? ` · ${q.header}` : ""}`}</Text>
            <Md text={q.question} />
            <div className="ask-opts">
              {q.options.map((o) => q.multi ? (
                <Checkbox key={o.label} size="xs" label={o.label} description={o.about} checked={mine.includes(o.label)} onChange={(e) => put(i, e.currentTarget.checked ? [...mine, o.label] : mine.filter((x) => x !== o.label))} />
              ) : (
                <button key={o.label} type="button" className="ask-opt" aria-pressed={mine.includes(o.label)} aria-label={o.label}
                  onClick={() => (one ? finish([[o.label]]) : (put(i, mine.includes(o.label) ? [] : [o.label]), setOwn(own.map((x, j) => (j === i ? "" : x)))))}>
                  <b>{o.label}</b>{o.about && <span>{o.about}</span>}
                </button>
              ))}
            </div>
            <Group gap={6} wrap="nowrap">
              <TextInput size="xs" placeholder="Свой ответ" aria-label={one ? "Свой ответ" : `Свой ответ на вопрос ${i + 1}`} value={own[i]} style={{ flex: 1 }}
                onChange={(e) => (setOwn(own.map((x, j) => (j === i ? e.currentTarget.value : x))), !q.multi && e.currentTarget.value && put(i, []))}
                onKeyDown={(e) => e.key === "Enter" && one && all[0].length > 0 && finish()} />
              {one && (q.multi || own[0].trim()) && <Button size="xs" disabled={!all[0].length} onClick={() => finish()}>Ответить</Button>}
            </Group>
            {one && seen && <div className="ask-seen">{seen}</div>}
          </div>
        );
      })}
      {!one && (
        <div className="askcard askdone" data-ask={ask.id}>
          <Group gap="sm" justify="space-between" wrap="nowrap">
            <Text size="sm">Отвечено {answered} из {qs.length}</Text>
            <Button size="xs" disabled={answered < qs.length} onClick={() => finish()}>Ответить</Button>
          </Group>
          {seen && <div className="ask-seen">{seen}</div>}
        </div>
      )}
    </>
  );
}

/** Разрешение и план: действия, которые назвал вопрос; отказ — с причиной, которую увидит модель. */
function Actions({ ask, send }: { ask: Ask; send: Send }) {
  const words = ACTION_WORD[ask.kind === "plan" ? "plan" : "permission"];
  const [deny, setDeny] = useTyped(ask.id + ":deny", () => false);
  const [why, setWhy] = useTyped(ask.id + ":why", () => "");
  const go = (a: AskAction) => send(actionAnswer(a, why), a === "deny" && why.trim() ? `${words[a]}: ${why.trim()}` : words[a]);
  if (deny) {
    return (
      <Group gap={6}>
        <TextInput autoFocus size="xs" placeholder={ask.kind === "plan" ? "Что доработать" : "Почему нельзя"} aria-label="Причина" value={why} onChange={(e) => setWhy(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && go("deny")} style={{ flex: 1 }} />
        <Button size="xs" color="red" onClick={() => go("deny")}>{words.deny}</Button>
        <Button size="xs" variant="subtle" onClick={() => setDeny(false)}>Назад</Button>
      </Group>
    );
  }
  return (
    <Group gap={6}>
      <Button size="xs" onClick={() => go("allow")}>{words.allow}</Button>
      {askActions(ask).includes("allow_always") && <Button size="xs" variant="default" onClick={() => go("allow_always")}>{words.allow_always}</Button>}
      <Button size="xs" variant="default" onClick={() => setDeny(true)}>{words.deny}</Button>
    </Group>
  );
}

function Form({ ask, send }: { ask: Ask; send: Send }) {
  const fields = formFields(ask.schema);
  const [v, setV] = useTyped<Record<string, unknown>>(ask.id + ":form", () => Object.fromEntries(fields.map((f) => [f.key, f.initial])));
  const set = (k: string, x: unknown) => setV({ ...v, [k]: x });
  return (
    <Group gap="xs" align="end">
      {fields.map((f) =>
        f.type === "number" ? <NumberInput key={f.key} size="xs" label={f.title} description={f.about} required={f.required} w={110} value={v[f.key] as number} onChange={(x) => set(f.key, x)} />
        : f.type === "boolean" ? <Switch key={f.key} size="xs" label={f.title} description={f.about} checked={!!v[f.key]} onChange={(e) => set(f.key, e.currentTarget.checked)} />
        : f.type === "enum" ? <Select key={f.key} size="xs" label={f.title} description={f.about} required={f.required} data={f.options} value={(v[f.key] as string) || null} onChange={(x) => set(f.key, x ?? "")} style={{ flex: "1 1 140px" }} />
        : <TextInput key={f.key} size="xs" label={f.title} description={f.about} required={f.required} value={String(v[f.key] ?? "")} onChange={(e) => set(f.key, e.currentTarget.value)} style={{ flex: "1 1 140px" }} />)}
      <Button size="xs" disabled={!formReady(fields, v)} onClick={() => send(formAnswer(fields, v), "форма заполнена")}>Отправить</Button>
      <Button size="xs" variant="default" onClick={() => send({ action: "decline" }, "форма отклонена")}>Отказаться</Button>
    </Group>
  );
}

/** Заголовок карточки: вид вопроса и имя, которое дала сессия. У плана заголовок — имя инструмента, а не слово человеку. */
const headOf = (ask: Ask) => (ask.title && ask.kind !== "plan" && ask.title !== KIND[ask.kind] ? `${KIND[ask.kind]} · ${ask.title}` : KIND[ask.kind]);

/** Вопрос, на который кнопкой уже не ответить. Ответили — варианты, выбранный выделен, и кто ответил;
 *  процесс умер, не дождавшись, — о чём спросили и из чего выбирать, целиком. open — нового хода ещё не было: ответ сообщением придёт сессии вместе с этим вопросом. */
export function AskedCard({ ask, got, at, open }: Pick<Extract<Row, { k: "asked" }>, "ask" | "got" | "at"> & { open: boolean }) {
  return (
    <div className={`askcard${open ? "" : " answered"}`} data-ask={ask.id} data-open={open ? "" : undefined} role="group" aria-label={got ? "Отвеченный вопрос" : headOf(ask)}>
      <Text size="xs" fw={600}>{headOf(ask)}</Text>
      {got ? got.qs.map((q, i) => (
        <div key={i} className="ask-q">
          <div className="asked-q"><Md text={q.question} /></div>
          <div className="asked-opts">{q.options.map((o) => <span key={o} className="asked-opt" aria-current={q.chosen.includes(o) ? "true" : undefined}>{q.chosen.includes(o) && <IconCheck size={13} />}{o}</span>)}</div>
        </div>
      )) : ask.kind === "permission" ? <div className="ask-in"><Permission ask={ask} /></div> : ask.kind !== "question" ? <Md text={ask.text} /> : questionsOf(ask).map((q, i) => (
        <div key={i} className="ask-q">
          <Md text={q.question} />
          {q.options.length > 0 && <ul className="gone-opts">{q.options.map((o) => <li key={o.label}><b>{o.label}</b>{o.about && ` — ${o.about}`}</li>)}</ul>}
        </div>
      ))}
      {!got && <Text size="sm">Процесс сессии перезапустился{open && " — ответьте сообщением"}</Text>}
      <div className="ask-seen">{[got && `ответил ${got.who}`, at].filter(Boolean).join(" · ")}</div>
    </div>
  );
}

/** На что просят разрешения: команда или правка, пояснение и путь. */
const Permission = ({ ask }: { ask: Ask }) => (
  <>
    <pre>{ask.text}</pre>
    {ask.notes && <Text size="sm">{ask.notes}</Text>}
    {ask.blocked && <Text size="sm">Путь: <span className="mono">{ask.blocked}</span></Text>}
  </>
);

export function AskCard({ callsign, ask }: { callsign: string; ask: Ask }) {
  const [whole, setWhole] = useState(false);
  const key = "ask:" + ask.id;
  const sent = usePending((p) => p.items[key]);
  const me = useFleet((f) => f.you?.person);
  const seen = seenWord(ask, me);
  const send: Send = (value, said) => later({ key, label: `${callsign}: отвечено «${said}»`, run: async () => {
    // не дошёл — карточка снова на месте вместе с набранным, и человек знает, что ответа не было
    if (await act(answer, { to: callsign, ask: ask.id, answer: value }, undefined, (e) => !!notifications.show({ title: "Ответ не ушёл", message: sayError(e), color: "red", autoClose: 15_000 }))) forget(ask.id);
  } });
  const head = headOf(ask);
  if (sent) return <div className="askcard" data-ask={ask.id}><Text size="sm" className="muted">{sent.replace(/^[^:]*: /, "")} — уходит сессии</Text></div>;
  if (ask.kind === "question") return <Questions ask={ask} send={send} head={head} seen={seen} />;
  return (
    <div className="askcard" data-ask={ask.id} data-open="" role="group" aria-label={head}>
      <Text size="xs" fw={600}>{head}</Text>
      {ask.kind === "permission" ? (
        <div className="ask-in">
          <Permission ask={ask} />
          {ask.rule && <Text size="sm">«Разрешать всегда» запомнит: <span className="mono">{ask.rule}</span></Text>}
          {ask.input != null && <button type="button" className="linkbtn" aria-expanded={whole} onClick={() => setWhole((w) => !w)}>{whole ? "Скрыть ввод" : "Весь ввод"}</button>}
          {whole && <pre>{JSON.stringify(ask.input, null, 2)}</pre>}
        </div>
      ) : ask.kind === "plan" ? <Md text={ask.text} /> : <Text size="sm">{ask.text}</Text>}
      {ask.kind === "permission" || ask.kind === "plan" ? <Actions ask={ask} send={send} />
        : ask.kind === "form" ? <Form ask={ask} send={send} />
        : (
          <Group gap={6}>
            {ask.url && <Button component="a" href={ask.url} target="_blank" rel="noreferrer" size="xs" w="fit-content">Открыть ссылку</Button>}
            <Button size="xs" variant="default" onClick={() => send({ action: "accept" }, "готово")}>Готово</Button>
            <Button size="xs" variant="subtle" onClick={() => send({ action: "cancel" }, "закрыто")}>Закрыть</Button>
          </Group>
        )}
      {seen && <div className="ask-seen">{seen}</div>}
    </div>
  );
}
