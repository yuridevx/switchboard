// Разговор голосом: что звучит из ответа, когда реплика уходит сообщением и с какой срочностью, когда рот молчит,
// когда голос выключается сам. Хук — на поддельном поставщике речи: тест сам зовёт уши и рот; лента — настоящая свёртка записей и живых кусков.
import type { Ask, SessionRow } from "@sb/protocol";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fold } from "../chat/fold.ts";
import { done, reply, say, seated, text, type Ev } from "../mock/convo.ts";
import type { Hearing, Speaking, Speech } from "../speech/contract.ts";
import { phraseMouth, phrases } from "../speech/mouth.ts";
import { IDLE_MS, spoken, useVoice, type VoiceIn } from "./voice.ts";

const T = 1_800_000_000_000;
const MARKUP = /[*_`#|]/;

/** Кусок текста ответа, который ещё пишется, — живой печатью ленты. */
const delta = (t: string): Ev => ({ t: "delta", part: "text", text: t });
/** Запись ответа: встаёт на место живой печати. */
const final = (t: string): Ev => reply([text(t)], T);

const row = (state: SessionRow["state"], ask?: Ask): SessionRow => ({
  callsign: "site@laptop", state, spec: { name: "site", cwd: "/w" }, by: "~a@b.c", since: T, ...(ask ? { ask } : {}),
});

/** Поддельный поставщик речи: запоминает обработчики ушей и рта, пишет вызовы рта и остановку ушей. */
function fakeSpeech() {
  const log = { listen: 0, speak: 0, add: [] as string[], end: 0, hush: 0, stop: 0, earsStop: 0 };
  let hearing: Hearing | null = null, speaking: Speaking | null = null;
  const speech: Speech = {
    name: "fake",
    able: () => true,
    listen(on) { log.listen++; hearing = on; return { stop: () => void log.earsStop++ }; },
    speak(on) {
      log.speak++;
      speaking = on;
      return { add: (t) => void log.add.push(t), end: () => void log.end++, hush: () => void log.hush++, stop: () => void log.stop++ };
    },
  };
  return { speech, log, hearing: () => hearing!, speaking: () => speaking! };
}

/** Голос сессии с лентой events: включён кнопкой; show() — лента и строка сессии изменились. */
function voiceOn(events: Ev[], state: SessionRow["state"] = "busy") {
  const f = fakeSpeech();
  const send = vi.fn(), words = vi.fn(), failed = vi.fn();
  let s = row(state);
  const props = (): VoiceIn => ({ s, view: fold(seated(events, "site@laptop")), speech: f.speech, send, words, failed });
  const h = renderHook((p: VoiceIn) => useVoice(p), { initialProps: props() });
  act(() => h.result.current.toggle());
  const show = (next: Partial<{ state: SessionRow["state"]; ask: Ask }> = {}) => {
    if (next.state || next.ask) s = row(next.state ?? s.state, next.ask ?? s.ask ?? undefined);
    h.rerender(props());
  };
  const ears = (fn: (x: Hearing) => void) => act(() => fn(f.hearing()));
  const mouth = (fn: (x: Speaking) => void) => act(() => fn(f.speaking()));
  return { ...f, h, send, words, failed, show, ears, mouth, push: (...e: Ev[]) => void events.push(...e) };
}

describe("голос: реплика человека", () => {
  it("эталон 1 · договорил — одно сообщение: слова растут, в конце пусто; ушло одно сообщение без срочности", () => {
    const v = voiceOn([say("вопрос", T)]);
    expect(v.h.result.current.state).toBe("listening");
    v.ears((e) => e.words("привет"));
    v.ears((e) => e.words("привет как"));
    v.ears((e) => e.words("привет как дела"));
    expect(v.h.result.current.state).toBe("hearing");
    v.ears((e) => e.turn("привет как дела"));
    expect(v.words.mock.calls.map((c) => c[0])).toEqual(["привет", "привет как", "привет как дела", ""]);
    expect(v.send).toHaveBeenCalledTimes(1);
    expect(v.send).toHaveBeenCalledWith("привет как дела", undefined, {});
    expect(v.h.result.current.state).toBe("listening");
  });

  it("эталон 2 · перебил речь: рот молчит сразу на первом слове; реплика уходит «сейчас» с прозвучавшими словами", () => {
    const v = voiceOn([say("расскажи", T)]);
    v.push(delta("Первая фраза. Вторая фраза. Третья"));
    v.show();
    expect(v.log.add).toEqual(["Первая фраза. Вторая фраза. Третья"]);
    expect(v.h.result.current.state).toBe("speaking");
    v.mouth((m) => m.spoken("Первая фраза."));
    v.mouth((m) => m.spoken("Вторая фраза."));
    v.ears((e) => e.words("стоп"));
    // рот заглушён до конца реплики
    expect(v.log.hush).toBe(1);
    expect(v.send).not.toHaveBeenCalled();
    v.ears((e) => e.turn("стоп, расскажи другое"));
    expect(v.send).toHaveBeenCalledTimes(1);
    expect(v.send).toHaveBeenCalledWith("стоп, расскажи другое", "now", { heard: "Первая фраза. Вторая фраза." });
  });

  it("эталон 3 · тихая работа не прерывается: рот молчит — реплика уходит без срочности и без heard", () => {
    // пока текста ответа не было
    const a = voiceOn([say("сделай", T)]);
    a.ears((e) => e.words("ещё"));
    a.ears((e) => e.turn("ещё одно"));
    expect(a.send).toHaveBeenCalledWith("ещё одно", undefined, {});
    // рот договорил и замолчал, сессия работает дальше
    const b = voiceOn([say("сделай", T)]);
    b.push(delta("Берусь за работу."));
    b.show();
    expect(b.log.add).toHaveLength(1);
    b.mouth((m) => m.spoken("Берусь за работу."));
    b.mouth((m) => m.idle());
    expect(b.h.result.current.state).toBe("listening");
    b.ears((e) => e.words("и тесты"));
    b.ears((e) => e.turn("и тесты прогони"));
    expect(b.send).toHaveBeenCalledTimes(1);
    expect(b.send).toHaveBeenCalledWith("и тесты прогони", undefined, {});
  });
});

describe("голос: что звучит", () => {
  it("эталон 4 · код не звучит: блок кода и таблица остаются на экране, звучат две фразы без разметки; ссылка звучит текстом", () => {
    const md = "Первая **важная** фраза.\n\n```ts\nconst x = 1;\n```\n\n| Проверка | До |\n|---|---|\n| тесты | 5 |\n\nВторая фраза с `кодом` внутри.";
    const said = spoken(md).split("\n").filter((l) => l.trim());
    expect(said).toEqual(["Первая важная фраза.", "Вторая фраза с кодом внутри."]);
    for (const l of said) expect(l).not.toMatch(MARKUP);
    expect(spoken("Смотри [документ](https://example.com/doc) сейчас.").trim()).toBe("Смотри документ сейчас.");
  });

  it("эталон 5а · звучит только новое: голос включён в сессии с готовым ответом — рту ничего не ушло", () => {
    const v = voiceOn([say("вопрос", T), reply([text("Уже сказанный ответ.")], T + 1_000), done(T + 2_000, 2_000)], "idle");
    v.show();
    expect(v.log.add).toEqual([]);
  });

  it("эталон 5б · звучит только новое: остаток прерванного ответа не звучит, ответ на новое сообщение — звучит", () => {
    const v = voiceOn([say("первый вопрос", T)]);
    v.push(delta("Первая фраза. "));
    v.show();
    expect(v.log.add).toEqual(["Первая фраза. "]);
    v.ears((e) => e.words("подожди"));
    // прерванный ответ ещё пишется, пока человек говорит и после его реплики
    v.push(delta("Вторая фраза. "));
    v.show();
    v.ears((e) => e.turn("подожди, другой вопрос"));
    v.push(delta("Третья фраза. "));
    v.show();
    // новое сообщение человека в ленте, следом — запись прерванного ответа: она встаёт на место его печати, до сообщения
    v.push(say("подожди, другой вопрос", T + 5_000), final("Первая фраза. Вторая фраза. Третья фраза. Четвёртая."));
    v.show();
    expect(v.log.add).toEqual(["Первая фраза. "]);
    v.push(delta("Новый ответ."));
    v.show();
    expect(v.log.add).toEqual(["Первая фраза. ", "Новый ответ."]);
  });

  it("эталон 5в · растущий текст: каждая выдача начинается с предыдущей — отданное раньше не меняется", () => {
    const md = "Вот план:\n\n- первый **жирный** пункт\n- второй [пункт](https://a.b/c) списка\n\n```js\nconst a = 1;\n```\n\n| к | в |\n|---|---|\n| 1 | 2 |\n\nВерсия 2.5 готова. Ещё [ссылка](http://x.y/z) и **конец** ответа.\nПоследняя строка";
    let prev = "";
    for (let i = 1; i <= md.length; i++) {
      const out = spoken(md.slice(0, i), true);
      expect(out.startsWith(prev), `на ${i}-м знаке «${prev}» → «${out}»`).toBe(true);
      prev = out;
    }
    // всё отданное — без разметки, число цело
    expect(prev).not.toMatch(MARKUP);
    expect(prev).toContain("Версия 2.5 готова.");
    expect(prev).toContain("Ещё ссылка и конец ответа.");
  });
});

describe("голос: вопрос, выключение, отказ", () => {
  it("эталон 6 · вопрос сессии звучит с вариантами", () => {
    const v = voiceOn([say("выбери", T)]);
    v.show({ ask: { id: "q1", kind: "question", text: "Какой путь берём?", options: [{ label: "Короткий" }, { label: "Надёжный" }], at: T } });
    const said = v.log.add.join("");
    expect(said).toContain("Какой путь берём?");
    expect(said).toContain("Короткий");
    expect(said).toContain("Надёжный");
    expect(v.log.end).toBeGreaterThan(0);
  });

  // чьё: факт — тикет pmx6r0757-w1675: ответ на вопрос уходит без строки «me», и сессия молчала до конца хода
  it("эталон 6б · ответил на вопрос голосом — продолжение того же хода звучит, сказанное до ответа второй раз не читается", () => {
    const v = voiceOn([say("выбери", T)]);
    v.push(delta("Есть два пути. "));
    v.show();
    v.show({ state: "waiting", ask: { id: "q1", kind: "question", text: "Какой берём?", at: T } });
    v.ears((e) => e.words("короткий"));
    // запись сказанного встаёт на место печати, пока человек говорит
    v.push(final("Есть два пути. Каждый рабочий."));
    v.show();
    const before = v.log.add.length;
    v.ears((e) => e.turn("короткий"));
    v.push(delta("Беру короткий. "));
    v.show({ state: "busy" });
    expect(v.log.add.slice(before)).toEqual(["Беру короткий. "]);
  });

  it("эталон 7 · выключил — тишина: рот остановлен, уши остановлены, состояние off", () => {
    const v = voiceOn([say("расскажи", T)]);
    v.push(delta("Долгий ответ идёт. "));
    v.show();
    expect(v.h.result.current.state).toBe("speaking");
    act(() => v.h.result.current.toggle());
    expect(v.log.stop).toBe(1);
    expect(v.log.earsStop).toBe(1);
    expect(v.h.result.current.state).toBe("off");
  });

  it("эталон 8 · поставщик оборвал связь: голос выключен, причина отдана, повторного listen нет", () => {
    const v = voiceOn([say("вопрос", T)]);
    v.ears((e) => e.fail("микрофон отключён"));
    expect(v.h.result.current.state).toBe("off");
    expect(v.failed).toHaveBeenCalledWith("микрофон отключён");
    v.show();
    expect(v.log.listen).toBe(1);
  });

  it("эталон 9 · десять минут тишины: голос выключается сам; слово человека отодвигает предел", () => {
    const a = voiceOn([say("вопрос", T)]);
    act(() => void vi.advanceTimersByTime(IDLE_MS));
    expect(a.h.result.current.state).toBe("off");
    expect(a.failed).toHaveBeenCalledTimes(1);

    const b = voiceOn([say("вопрос", T)]);
    act(() => void vi.advanceTimersByTime(IDLE_MS - 60_000));
    b.ears((e) => e.words("алло"));
    act(() => void vi.advanceTimersByTime(IDLE_MS - 1));
    expect(b.h.result.current.state).not.toBe("off");
    expect(b.failed).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(b.h.result.current.state).toBe("off");
    expect(b.failed).toHaveBeenCalledTimes(1);
  });
});

describe("рот по фразам", () => {
  it("фраза кончается знаком с пробелом или концом строки; точка в конце куска — ещё не конец", () => {
    expect(phrases("Первая. Вторая! Версия 2.")).toEqual([["Первая.", "Вторая!"], "Версия 2."]);
    expect(phrases("строка без точки\n")).toEqual([["строка без точки"], ""]);
  });

  it("фразы играются по одной по порядку; после последней — idle", () => {
    const played: string[] = [], heard: string[] = [];
    let idle = 0, finish: (() => void) | null = null;
    const m = phraseMouth({ spoken: (t) => void heard.push(t), idle: () => void idle++, fail() {} }, (p, d) => (played.push(p), (finish = d), () => {}));
    m.add("Один. Два. Три");
    expect(played).toEqual(["Один."]);
    finish!();
    expect(played).toEqual(["Один.", "Два."]);
    m.end();
    expect(played).toEqual(["Один.", "Два."]);
    finish!();
    expect(played).toEqual(["Один.", "Два.", "Три"]);
    expect(idle).toBe(0);
    finish!();
    expect(heard).toEqual(["Один.", "Два.", "Три"]);
    expect(idle).toBe(1);
  });

  it("hush обрывает играющую фразу и бросает очередь", () => {
    const played: string[] = [];
    let cut = 0;
    const m = phraseMouth({ spoken() {}, idle() {}, fail() {} }, (p) => (played.push(p), () => void cut++));
    m.add("А. Б. В. ");
    expect(played).toEqual(["А."]);
    m.hush();
    expect(cut).toBe(1);
    m.add("Г. ");
    expect(played).toEqual(["А.", "Г."]);
  });
});
