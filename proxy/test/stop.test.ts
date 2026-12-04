// Штатная остановка посредника. Источник свойства — устав: «не принимает новое → доводит текущее → закрывает соединения с причиной → выходит».
import { describe, expect, it } from "vitest";
import { until } from "../stand/index.ts";
import { answer, live, mcp, seen } from "./kit.ts";

describe("остановка", () => {
  it("начатый вызов дорабатывает, новый получает отказ, канал закрывается с причиной", async () => {
    const { s, host, secret } = await live();
    const started = mcp(s, secret);
    await seen(s);
    const stopped = s.proxy.stop("SIGTERM");
    // новый вызов: дверь уже не слушает либо отказывает словом — до сервера инструментов он не доходит
    const late = await mcp(s, secret).then((r) => r.status, () => "нет соединения");
    expect(["нет соединения", 503]).toContain(late);
    await answer(s, 0, '{"done":1}');
    expect(await (await started).text()).toBe('{"done":1}');
    await stopped;
    expect(s.tools.seen).toHaveLength(1);
    await until(() => host.closed, "канал закрыт");
    expect(host.frames).toMatchObject([{ type: "bye", why: "SIGTERM" }]);
  });
});
