// Живая проверка «страница узнаёт об изменении»: node tools/fleet/live-feed.mjs <флот> <устройство с пропуском>
// Две открытые страницы одного устройства: запись одной доходит до второй кадром «изменилось» от хозяина записи — вторая перечитывает запросом.
// Соединение, открытое заново, получает снимок картины: по нему страница перечитывает всё.
import { check, Failed } from "./harness.mjs";

await check(async (t) => {
  // своя настройка человека проверки: хозяин записи — служба настроек, чужого запись не задевает
  const name = "live-feed-" + t.tag;
  t.defer("настройка " + name, (go) => go("prefs.set", { name, value: null }));
  let second = t.feed();
  const types = () => `кадры второго соединения: ${second.frames.map((f) => (f.type === "changed" ? "changed " + f.from : f.type)).join(", ") || "нет"}`;

  await t.step("запись дошла до второй страницы кадром «изменилось» от хозяина записи; новое значение прочитано запросом", async () => {
    // снимок картины — соединение принято флотом: кадр записи, сделанной раньше, прошёл бы мимо него
    await t.wait("снимок картины на втором соединении", () => second.frames.some((f) => f.type === "roster"), types);
    const from = second.frames.length;
    await t.must("prefs.set", { name, value: { tag: t.tag } });
    await t.wait("кадр changed от .prefs на втором соединении", () => second.frames.slice(from).some((f) => f.type === "changed" && f.from === ".prefs"), types);
    const got = (await t.must("prefs.get", { prefix: name })).values[name];
    if (got?.tag !== t.tag) throw new Failed(`после кадра настройка ${name} — ${JSON.stringify(got) ?? "нет"}, а записано { tag: ${t.tag} }`);
    return `кадров после записи: ${second.frames.length - from}`;
  });

  await t.step("соединение закрыто и открыто заново: пришёл новый снимок картины", async () => {
    second.close();
    second = t.feed();
    await t.wait("снимок картины на новом соединении", () => second.frames.some((f) => f.type === "roster"), types);
  });
});
