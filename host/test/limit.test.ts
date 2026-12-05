// Эталоны ожидания с пределом на поддельных часах Host. Два понятия — два имени:
// within договора — «успела — её ответ, нет — отказ» (слово: тикет plat-frame-4, механизм один на флот);
// waitOr ядра — «успела — её ответ, нет — значение вместо отказа» (чьё: код, host/src/core/clock.ts).
import { describe, expect, it } from "vitest";
import { Refusal, within } from "@sb/protocol";
import { waitOr } from "../src/core/clock.ts";
import { FakeClock } from "../stand/index.ts";

const never = new Promise<string>(() => {});

describe("предел с отказом: within договора на часах ядра", () => {
  it("работа не ответила к пределу — отказ timeout со словом причины, по часам ядра", async () => {
    const clock = new FakeClock();
    const got = within(never, 5_000, "служба не ответила", clock).catch((e: unknown) => e);
    expect(clock.pending()).toEqual([5_000]);
    clock.advance(5_000);
    const e = await got;
    expect(e).toBeInstanceOf(Refusal);
    expect(e).toMatchObject({ word: "timeout", why: "служба не ответила" });
  });

  it("свой отказ вызывающего приходит вместо timeout", async () => {
    const clock = new FakeClock();
    const got = within(never, 5_000, () => new Refusal("sdk_error", "Claude не ответил"), clock).catch((e: unknown) => e);
    clock.advance(5_000);
    expect(await got).toMatchObject({ word: "sdk_error", why: "Claude не ответил" });
  });

  it("работа успела — её ответ, таймер снят; её сбой приходит как есть", async () => {
    const clock = new FakeClock();
    expect(await within(Promise.resolve("ответ"), 5_000, "поздно", clock)).toBe("ответ");
    const fail = new Error("сбой работы");
    expect(await within(Promise.reject(fail), 5_000, "поздно", clock).catch((e: unknown) => e)).toBe(fail);
    expect(clock.pending()).toEqual([]);
  });
});

describe("ожидание со значением: waitOr ядра", () => {
  it("работа не ответила к пределу — значение вместо отказа", async () => {
    const clock = new FakeClock();
    const got = waitOr(clock, never, 5_000, () => "заглушка");
    clock.advance(5_000);
    expect(await got).toBe("заглушка");
  });

  it("работа успела — её ответ, а не значение", async () => {
    const clock = new FakeClock();
    expect(await waitOr(clock, Promise.resolve("ответ"), 5_000, () => "заглушка")).toBe("ответ");
  });
});
