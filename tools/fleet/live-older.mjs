// Живая проверка ленты сессии: node tools/fleet/live-older.mjs [флот] [устройство] [машина]
// Длинный разговор на выложенной странице в браузере, 1280 мышью и 390 пальцем: прокрутка к верху сама читает страницу истории раньше — одним
// запросом за раз, с индикатором; после вставки строка, что была на экране, стоит на том же месте (±2 px); у начала разговора — метка, запросов
// больше нет; «К последнему» возвращает прилипание к низу; колесо у конца ленту не растит. Ответ истории проверка держит сама: «пока страница идёт» — её вход, а не гонка со службой.
// Длина разговора — SB2_FEED_TURNS ходов (30: одна страница раньше); снимки — dist/live/older.
import path from "node:path";
import { check, Failed } from "./harness.mjs";
import { say, turn as script } from "./turn.mjs";

const TURNS = Number(process.env.SB2_FEED_TURNS ?? 30);
/** Ответ хода — абзац: лента из таких выше окна в десятки раз. */
const long = (i) => `ответ-${i} ` + "лента сессии держит место при вставке страницы раньше ".repeat(6 + (i % 5) * 3).trim();

await check(async (t) => {
  const s = await t.session({ name: "older" });
  const cs = s.callsign;

  await t.step(`разговор из ${TURNS} ходов стоит в истории флота`, async () => {
    let end;
    for (let i = 1; i <= TURNS; i++) end = (await s.turn(script(say(long(i))))).end.seq;
    const h = await s.history(end);
    if (end <= 80) throw new Failed(`в разговоре ${end} записей: страницы раньше у него нет`);
    return `записей ${end}, разговор ${h.talk}`;
  });

  for (const [width, height, finger] of [[1280, 800, false], [390, 844, true]]) {
    const page = await t.page({ width, height, ...(finger ? { hasTouch: true, isMobile: true } : {}) });
    const shot = (name) => page.screenshot({ path: path.join(t.shots(), `${name}-${width}.png`) });
    const feed = page.locator(".feed").first();
    const edge = () => page.evaluate(() => document.querySelector(".feed [data-edge]")?.getAttribute("data-edge") ?? null);
    /** запросы страницы раньше: все по порядку и те, что ждут, пока проверка отпустит */
    const asked = [], held = [];
    await page.route("**/call", async (route) => {
      const f = route.request().postDataJSON();
      // чья страница, запрос называет номером разговора; другого разговора на экране нет
      if (f?.type !== "session.history" || f.before === undefined) return route.continue();
      asked.push(f.before);
      await new Promise((go) => held.push(go));
      await route.continue();
    });
    await page.goto(`${t.base}/#/work/${cs}`);
    await t.wait("лента сессии открыта: первый отрезок истории на месте", () => page.evaluate(() => document.querySelectorAll(".feed-in > .reply").length > 5));

    const box = await feed.boundingBox();
    const x = box.x + box.width / 2;
    const cdp = finger ? await page.context().newCDPSession(page) : null;
    /** Жест к началу ленты (up) или к концу: колесо мыши; палец идёт по ленте и отпускает на ходу — Chrome докручивает инерцией. */
    const pull = async (up, far = true) => {
      if (!cdp) return void (await page.mouse.move(x, box.y + box.height / 2), await page.mouse.wheel(0, (up ? -1 : 1) * (far ? 4000 : 120)));
      const from = up ? box.y + 60 : box.y + box.height - 60, to = far ? (up ? box.y + box.height - 40 : box.y + 40) : from + (up ? 50 : -50);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: from }] });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from + ((to - from) * i) / 6 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    /** Лента встала: два чтения прокрутки подряд дали одно место — инерция жеста кончилась. */
    const still = () => {
      let was = -1;
      return t.wait("лента встала после жеста", async () => {
        const at = await feed.evaluate((el) => el.scrollTop);
        return at === was || void (was = at);
      });
    };
    const how = finger ? "пальцем" : "мышью";

    let pages = 0, worst = 0;
    await t.step(`${width} · прокрутка ${how} к верху читает страницы раньше сама: одна за раз, индикатор, видимая строка на месте`, async () => {
      for (;;) {
        await t.wait("страница раньше запрошена или лента дошла до начала разговора", async () => held.length > 0 || (await edge()) === "start" || void (await pull(true)));
        if (!held.length) break;
        await t.wait("индикатор «загружаю раньше» у верха ленты", async () => (await edge()) === "loading");
        // дрожание прокрутки, пока страница идёт: второй запрос не уходит
        for (const up of [true, false, true, false, true]) await pull(up, false);
        await still();
        if (held.length !== 1) throw new Failed(`пока страница раньше шла, ушло запросов: ${held.length}`);
        if (!pages) await shot("loading");
        // строка у верха окна и её место; дальше видимое двигает только вставка — сдвиг меряется в кадре вставки, после якоря ленты
        const rows = await feed.evaluate((el) => {
          const top = el.getBoundingClientRect().top, w = window;
          const seen = [...el.querySelectorAll(".feed-in > :not([data-edge])")].find((r) => r.getBoundingClientRect().bottom > top + 30);
          const was = seen.getBoundingClientRect().top;
          w.__shift = 0;
          w.__seen?.disconnect();
          const read = () => void (w.__shift = Math.max(w.__shift, Math.abs(seen.getBoundingClientRect().top - was)));
          w.__seen = new ResizeObserver(read);
          w.__seen.observe(el.querySelector(".feed-in"));
          w.__read = read;
          return el.querySelectorAll(".feed-in > *").length;
        });
        held.shift()();
        await t.wait("страница раньше встала в ленту", async () => (await feed.evaluate((el) => el.querySelectorAll(".feed-in > *").length)) !== rows || (await edge()) === "start");
        const shift = await page.evaluate(() => (window.__read(), window.__shift));
        if (shift > 2) throw new Failed(`после вставки страницы ${pages + 1} видимая строка ушла на ${shift.toFixed(1)} px`);
        worst = Math.max(worst, shift);
        if (!pages++) await shot("after");
      }
      if (!pages) throw new Failed("лента дошла до начала разговора без единой страницы раньше");
      return `страниц ${pages}, запросов ${asked.length}, худший сдвиг ${worst.toFixed(2)} px`;
    });

    await t.step(`${width} · у начала разговора — метка; прокрутка запросов больше не шлёт`, async () => {
      await t.wait("метка «начало разговора»", () => page.evaluate(() => document.querySelector('.feed [data-edge="start"]')?.textContent === "начало разговора"));
      await t.wait("лента у самого верха", async () => (await feed.evaluate((el) => el.scrollTop)) === 0 || void (await pull(true)));
      const n = asked.length;
      for (const up of [false, true, false, true]) await pull(up, false);
      await still();
      await shot("start");
      if (asked.length !== n || asked.length !== pages) throw new Failed(`запросов страницы раньше ${asked.length}, страниц ${pages}; у начала разговора было ${n}`);
      if (new Set(asked).size !== asked.length) throw new Failed(`одна страница запрошена дважды: ${asked.join(" ")}`);
      return `запросы: до записей ${asked.join(", ")}`;
    });

    await t.step(`${width} · «К последнему» возвращает к низу: новая запись хода — на экране`, async () => {
      await page.getByRole("button", { name: "К последнему" }).click();
      const word = `низ-${width}`;
      await s.turn(script(say(word)));
      await t.wait("ответ нового хода в ленте", () => page.locator(".feed .reply").filter({ hasText: word }).last().isVisible());
      let gap;
      await t.wait("лента у низа", async () => (gap = await feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)) < 2, () => `до низа ${gap} px`);
    });
    await page.context().close();
  }

  // чьё: запись владельца 25 дек. — при масштабе 150 % пустота под последней строкой росла с каждым щелчком колеса. Масштаб — настоящий:
  // с масштабом из эмуляции окна дробей у высоты ленты нет, и прежний код проходил
  await t.step("масштаб 150 % · колесо у конца ленты не добавляет под последней строкой пустоты", async () => {
    const page = await t.page({ profile: true, viewport: null, args: ["--force-device-scale-factor=1.5", "--window-size=1240,900"] });
    await page.goto(`${t.base}/#/work/${cs}`);
    await t.wait("лента сессии открыта", () => page.evaluate(() => document.querySelectorAll(".feed-in > .reply").length > 5));
    const box = await page.locator(".feed").first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    let worst = 0;
    // высота окна ленты с разной дробью: её округление и давало ленте запас
    for (const part of [0, 0.2, 0.4, 0.6, 0.8]) {
      await page.evaluate((v) => (document.querySelector(".dock").style.paddingBottom = `${10 + v}px`), part);
      for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 100), await page.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))));
      worst = Math.max(worst, await page.evaluate(() => { const rows = document.querySelector(".feed-in"); return rows.getBoundingClientRect().bottom - rows.lastElementChild.getBoundingClientRect().bottom; }));
    }
    if (worst > 1) throw new Failed(`под последней строкой ${worst.toFixed(0)} px пустоты`);
    return `пустоты ${worst.toFixed(2)} px`;
  });
});
