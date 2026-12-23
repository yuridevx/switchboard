// Тикет ложится на карту сам: по файлам и записям, названным в его тексте.
// чьё: page/d-project-map; десять настоящих тикетов 23 дек. — области назвал слепой читатель, не видевший правила. На всех 845 область та же у 70 %
import { describe, expect, it } from "vitest";
import { areaOf, type Held, spotter } from "./map.ts";

/** Фичи, которые держат названные в случаях файлы: место, имя, файлы. */
const FEATS: Held[] = `
  fleet fleet-picture: platform/src/fleet.ts platform/src/machine.ts protocol/src/contracts/fleet.ts web/src/store/fleet.ts
  fleet host: host/src/modules/*/contract.ts host/src/modules/machine/machine.ts
  fleet machines: host/src/modules/machine/machine.ts protocol/src/contracts/machine.ts
  fleet new-computer: host/src/modules/points/points.ts platform/src/fleet.ts
  fleet people: platform/src/fleet.ts protocol/src/contracts/fleet.ts
  fleet projects: platform/src/fleet.ts protocol/src/contracts/fleet.ts
  fleet request-path: services/src/machine.ts web/src/store/fleet.ts services/src/modules/*/contract.ts
  fleet scripts: protocol/src/contracts/machine.ts platform/src/fleet.ts
  links mcp-tools: protocol/src/contracts/session.ts
  links messages: services/src/machine.ts protocol/src/contracts/session.ts platform/src/machine.ts
  links oauth: platform/src/fleet.ts
  links session-now: platform/src/fleet.ts protocol/src/contracts/fleet.ts
  memory docs-screen: services/src/modules/memory/memory.ts
  memory memory-word: host/src/modules/memory/memory.ts services/src/modules/memory/memory.ts protocol/src/contracts/memory.ts
  memory page-notes: host/src/modules/memory/memory.ts
  memory project-memory: host/src/modules/memory/memory.ts services/src/modules/memory/memory.ts memory/git/src/run.ts protocol/src/contracts/memory.ts
  memory skills: host/src/modules/memory/memory.ts protocol/src/contracts/memory.ts
  observe history-search: host/src/modules/machine/machine.ts
  observe machine-journal: host/src/modules/machine/machine.ts
  page page-shell: web/src/screens/screens.css
  release box: tools/box/**
  resources account-choice: host/src/modules/model/model.ts
  resources accounts: services/src/modules/keys/keys.ts protocol/src/contracts/keys.ts proxy/src/keys.ts
  resources plan:
  resources pools: protocol/src/contracts/keys.ts
  resources proxy: proxy/src/proxy.ts proxy/src/door.ts proxy/src/channel.ts proxy/src/upstream.ts proxy/src/socks.ts proxy/src/fleet.ts host/src/core/proxy.ts protocol/src/contracts/proxy.ts
  sessions archive: host/src/modules/points/** host/src/core/engine/memory.ts web/src/session/Inspector.tsx
  sessions context: web/src/session/Inspector.tsx host/src/modules/model/model.ts host/src/core/session.ts
  sessions fork: host/src/core/session.ts
  sessions harnesses: host/src/core/engine/** protocol/src/contracts/proxy.ts
  sessions model-switch: host/src/modules/model/model.ts web/src/session/Dock.tsx host/src/core/session.ts protocol/src/contracts/session.ts
  sessions questions: protocol/src/contracts/session.ts host/src/core/session.ts
  sessions rewind: host/src/core/session.ts
  sessions session-move: host/src/modules/points/points.ts protocol/src/contracts/session.ts
  sessions session-open: protocol/src/contracts/session.ts host/src/core/session.ts
  sessions session-stop: host/src/core/session.ts
  sessions session-troubles: host/src/core/session.ts web/src/session/Inspector.tsx
  sessions session-values: web/src/session/Inspector.tsx protocol/src/contracts/session.ts protocol/src/contracts/proxy.ts
  sessions session-work: web/src/session/Dock.tsx web/src/session/Inspector.tsx protocol/src/contracts/session.ts host/src/core/session.ts
  sessions talk-input: host/src/core/session.ts protocol/src/contracts/session.ts
  sessions work-list: web/src/store/fleet.ts
`.trim().split("\n").map((l) => { const [, place, id, code] = /^\s*(\S+) (\S+): ?(.*)$/.exec(l)!; return { id, place: `system/${place}`, code: code.split(" ").filter(Boolean) }; });
const LINKS = ["account-choice","accounts","plan","pools"].map((from) => ({ from, to: "d-resources-plan" }));
const CASES: Array<[refs: string[], want: string]> = [
  [["proxy/src/socks.ts","tools/box/socks.mjs","protocol/src/contracts/services.ts","upstream.ts","protocol/src/contracts/socks.test.ts"], "resources proxy"],
  [["services/src/modules/keys/keys.ts","host/src/modules/model/model.ts"], "resources accounts"],
  [["host/src/modules/points/points.ts","host/src/core/session.ts","points.ts","host/test/open.test.ts","page/session-move"], "sessions session-move"],
  [["memory/git/src/run.ts","host/src/modules/memory/memory.ts"], "memory project-memory"],
  [["screens.css","page/f-trim-tables"], "page page-shell"],
  [["host/src/modules/points/git.ts","host/test/points-git.test.ts"], "sessions archive"],
  [["host/src/modules/memory/memory.ts","host/test/zz-loss.test.ts"], "memory"],
  [["proxy/src/door.ts","protocol/src/contracts/machine.ts","host/src/core/engine/door.ts","proxy/test/secret.test.ts","contracts/proxy.ts","proxy/src/channel.ts"], "resources proxy"],
  [["page/d-project-root","web/src/session/Dock.tsx","web/src/session/Inspector.tsx","web/src/mock/fleet.ts","Dock.tsx","Talk.tsx"], "sessions session-work"],
  [["page/d-resources-plan"], "resources"],
];
const spot = spotter(FEATS, LINKS, "system", { page: { place: "system/page" }, talk: {} }), says = (refs?: string[], board = "talk") => { const { area, feat } = spot({ board, ...(refs ? { refs } : {}) }); return [area?.slice("system/".length), feat].filter(Boolean).join(" "); };

describe("тикет на карте", () => {
  it.each(CASES)("%j", (refs, want) => expect(says(refs)).toBe(want));
  it("ничего не назвал или назвал чужое — место его доски; у доски места нет — вне областей", () => {
    expect([says(undefined, "page"), says(["README.md", "page/net-takoj"], "page"), says(["README.md"])]).toEqual(["page", "page", ""]);
  });
  it("порядок имён и повторы ответа не меняют", () => {
    for (const [refs, want] of CASES) expect(says([...refs, ...refs].reverse())).toBe(want);
  });
  it("код фичи — файлом, папкой и шаблоном; имя без пути — только когда файл с ним один", () => {
    const at = spotter([{ id: "a", place: "x/a", code: ["src/one/", "lib/**/*.css"] }, { id: "b", place: "x/b", code: ["src/two.ts", "src/kit/two.ts", "src/only.ts"] }], [], "x", {}), of = (r: string) => at({ board: "", refs: [r] }).feat;
    expect(["src/one/deep/f.ts", "lib/a/b.css", "lib/a/b.ts", "src/two.ts", "two.ts", "only.ts"].map(of)).toEqual(["a", "a", undefined, "b", undefined, "b"]);
  });
  it("корень карты не назван — области — верхние места", () => {
    expect([areaOf("code/front", ""), areaOf("system/page/x", "system"), areaOf("code", "system"), areaOf("system", "system")]).toEqual(["code", "system/page", undefined, undefined]);
  });
});
