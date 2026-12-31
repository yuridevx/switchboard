// Разговор голосом: уши и рот — у поставщика речи (web/src/speech), мозг — сессия.
// Страница делает три вещи: отдаёт сказанное человеком сообщением, отдаёт рту текст ответа по мере прихода
// и глушит рот, когда человек заговорил поверх ответа.
import { inTurn, type SessionRow, type Voice } from "@sb/protocol";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { View } from "../chat/fold.ts";
import type { Mouth, Speech } from "../speech/index.ts";
import type { Priority } from "./talk.ts";

/** Сколько разговор голосом живёт без слов человека и без речи: открытый микрофон не остаётся забытым. */
export const IDLE_MS = 10 * 60_000;

const inline = (line: string) => line.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`~]+/g, "");

/** Что из ответа звучит: текст без разметки. Код, таблицы и картинки остаются на экране.
 *  open — ответ ещё пишется. Тогда последняя строка без конца отдаётся, только когда уже видно, что она обычный текст,
 *  и только до незакрытой ссылки: отданное раньше не меняется, сколько бы текста ни пришло следом. */
export function spoken(md: string, open = false): string {
  const lines = md.split("\n");
  const tail = open ? lines.pop()! : "";
  let out = "", code = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) { code = !code; continue; }
    if (code || /^\s*\|/.test(line)) continue;
    const said = inline(line.replace(/^\s*(#{1,6}|[-*+]|\d+[.)])\s+/, ""));
    if (said.trim()) out += said + "\n";
  }
  // строка, которая начинается со знака разметки, ждёт своего конца: это может быть код, таблица, список или заголовок
  if (!code && /^\s*[^\s|`#>\-*+\d![]/.test(tail)) {
    const link = tail.lastIndexOf("[");
    const open = link >= 0 && !tail.includes(")", link);
    out += inline(open ? tail.slice(0, tail[link - 1] === "!" ? link - 1 : link) : tail);
  }
  return out;
}

/** Текст ответа сессии после сообщения с ключом after: только её собственные слова, без размышлений, инструментов и субагентов. */
export function answerText(view: View, after: string | null, open: boolean): string {
  const from = after === null ? 0 : view.rows.findIndex((r) => r.key === after) + 1;
  let md = "";
  // дописанный кусок кончается концом строки: его последняя фраза звучит, не дожидаясь следующего куска
  for (const r of view.rows.slice(from)) if (r.k === "reply") for (const p of r.parts) if (p.k === "text") md += p.live ? p.text : p.text + "\n";
  return spoken(md, open);
}

/** Срочность реплики: перебил речь — «сейчас» (ход, который ещё пишет ответ, прерван); сказал, пока сессия молча работает, — «следующим». */
export const urgency = (cut: boolean): Priority | undefined => (cut ? "now" : undefined);

export type VoiceState = "off" | "listening" | "hearing" | "speaking";
export type VoiceApi = { state: VoiceState; toggle(): void; /** замолчать кнопкой: остаток этого ответа не звучит */ hush(): void };
export type VoiceIn = {
  s: SessionRow; view: View; speech: Speech | null;
  /** отправить реплику */
  send(text: string, priority: Priority | undefined, voice: Voice): void;
  /** показать, что слышно сейчас */
  words(text: string): void;
  /** голос выключился сам: причина словами */
  failed(why: string): void;
};

/** Голос одной сессии. */
export function useVoice(o: VoiceIn): VoiceApi {
  const [on, setOn] = useState(false);
  const [state, setState] = useState<VoiceState>("off");
  const ref = useRef(o);
  ref.current = o;
  const mouth = useRef<Mouth | null>(null);
  /** me — последнее сообщение человека; after — с какой строки ленты звучит ответ; fed — сколько знаков уже отдано рту; heard — что прозвучало последним;
   *  cut — человек перебил речь; talking — рот говорит; mute — остаток этого ответа не звучит */
  const at = useRef<{ me: string | null; after: string | null; fed: number; heard: string; cut: boolean; talking: boolean; mute: boolean }>({ me: null, after: null, fed: 0, heard: "", cut: false, talking: false, mute: false });
  /** часы тишины: заводятся заново на каждое слово человека и каждый кусок ответа */
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const awake = useRef(() => {});

  useEffect(() => {
    if (!on || !o.speech) return void setState("off");
    const a = at.current;
    const off = (why: string) => { setOn(false); ref.current.failed(why); };
    awake.current = () => {
      clearTimeout(idle.current);
      idle.current = setTimeout(() => off("десять минут тишины: разговор голосом выключен"), IDLE_MS);
    };
    awake.current();
    setState("listening");
    const m = (mouth.current = o.speech.speak({
      spoken: (text) => (a.heard = (a.heard + " " + text).slice(-80).trim()),
      idle: () => { a.talking = false; setState((s) => (s === "speaking" ? "listening" : s)); },
      fail: off,
    }));
    const ears = o.speech.listen({
      words(text) {
        awake.current();
        // человек заговорил поверх ответа — рот молчит сразу, не дожидаясь конца реплики
        if (a.talking) { m.hush(); a.talking = false; a.cut = true; }
        // пока человек говорит, рот новое не берёт: остаток этого ответа — на экране
        a.mute = true;
        setState("hearing");
        ref.current.words(text);
      },
      turn(text) {
        awake.current();
        ref.current.words("");
        const cut = a.cut;
        a.cut = false;
        setState("listening");
        if (text.trim()) ref.current.send(text.trim(), urgency(cut), cut && a.heard ? { heard: a.heard } : {});
        // ответ на вопрос продолжает тот же ход: глушить нечего — пока сессия ждала, она не говорила
        if (!text.trim() || ref.current.s.ask?.kind === "question") a.mute = false;
      },
      fail: off,
    });
    return () => { clearTimeout(idle.current); ears.stop(); m.stop(); mouth.current = null; };
  }, [on, o.speech]);

  // новое сообщение человека — ответ звучит с него. Место считается до текста ответа: рту не уходит ни прежний ответ, ни вся лента
  const lastMe = on ? (o.view.rows.findLast((r) => r.k === "me")?.key ?? null) : null;
  if (on && lastMe !== at.current.me) Object.assign(at.current, { me: lastMe, after: lastMe, fed: 0, heard: "", mute: false });

  // текст ответа растёт — рту уходит прирост; фразы режет рот
  const busy = inTurn(o.s.state) && o.s.state !== "waiting";
  const text = on ? answerText(o.view, at.current.after, busy) : "";
  useEffect(() => {
    const a = at.current, m = mouth.current;
    if (!m) return;
    // заглушённый ответ рту не идёт: место чтения стоит на конце текста
    if (text.length < a.fed || a.mute) a.fed = text.length;
    if (text.length > a.fed) {
      awake.current();
      m.add(text.slice(a.fed));
      a.fed = text.length;
      a.talking = true;
      setState((s) => (s === "hearing" ? s : "speaking"));
    }
    if (!busy) m.end();
  }, [text, busy]);

  // вопрос сессии звучит вместе с вариантами
  const ask = o.s.ask;
  const sayAsk = useEffectEvent(() => {
    const m = mouth.current;
    if (!m || !ask || ask.kind !== "question") return;
    awake.current();
    m.add(`${ask.text} ${ask.options?.length ? "Варианты: " + ask.options.map((x) => x.label).join(", ") + "." : ""}\n`);
    m.end();
    at.current.talking = true;
    setState((s) => (s === "hearing" ? s : "speaking"));
  });
  // один раз на вопрос: тот же вопрос приходит с каждым кадром строки сессии
  useEffect(() => sayAsk(), [ask?.id]);

  return {
    state: on ? state : "off",
    toggle: () => {
      // звучит только новое: всё, что уже в ленте, человек видел
      if (!on) Object.assign(at.current, { me: o.view.rows.findLast((r) => r.k === "me")?.key ?? null, after: o.view.rows.at(-1)?.key ?? null, fed: 0, heard: "", cut: false, talking: false, mute: false });
      setOn(!on);
    },
    hush: () => { mouth.current?.hush(); at.current.talking = false; at.current.mute = true; setState("listening"); },
  };
}
