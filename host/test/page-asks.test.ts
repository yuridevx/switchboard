// Просьбы страницы — настоящему Host: ответы те же, что в общем списке договора; по нему же проверяют мок страницы.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { FABLE, HAIKU, K3, MACHINE_SAYS, OPUS, walkMachine } from "@sb/protocol/testing";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as model } from "../src/modules/model/model.ts";
import { stand, type Stand, until } from "../stand/index.ts";
import { world } from "./memory-world.ts";

const PULT = "pult~yuri@example.com", EFFORTS = ["low", "medium", "high", "xhigh", "max"];
let st: Stand;
afterEach(() => st.stop());

it("на каждую просьбу страницы машина отвечает, как сказано в общем списке", async () => {
  const { remote } = world([["seed", "начало", { "site/memory/a.md": "---\nname: А\ndescription: а\ntype: fact\ntags: []\n---\nа\n", "infra/memory/b.md": "---\nname: Б\ndescription: б\ntype: fact\ntags: []\n---\nб\n" }]]);
  st = await stand({ modules: [chat(), model(), memory({ url: () => remote })], start: false });
  const h = st.services.handlers, project = (id: string) => ({ id, name: id, members: ["~yuri@example.com"], repo: `team/kit/${id}` });
  h["people.list"] = () => ({ people: [], projects: [project("site"), project("infra")] });
  h["keys.list"] = () => ({ keys: [{ name: "claude/yuri@example.com", protocol: "claude", at: 1, tail: "t" }] });
  h["keys.models"] = ({ name }: any) => ({ models: name === "kimi" ? [{ id: K3, window: 262_144, efforts: ["low", "high", "max"] }] : [{ id: FABLE, window: 1_000_000, efforts: EFFORTS }, { id: OPUS, window: 1_000_000, efforts: EFFORTS }, { id: HAIKU, window: 200_000 }] });
  h["github.token"] = () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER });
  h["repos.get"] = () => ({ repos: [] });
  h["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [] });
  h["memory.pushed"] = () => ({ sites: [] });
  await st.kernel.start();
  const other = join(st.dir, "other");
  mkdirSync(other);
  const got = await walkMachine((type, f) => st.request(type, JSON.parse(JSON.stringify(f).replaceAll('"DIR2"', JSON.stringify(other)).replaceAll('"DIR"', JSON.stringify(st.dir))), PULT),
    async (callsign, state) => {
      // ход начинает процесс программы: на стенде за него говорит тест
      if (state === "busy") await until(() => st.proc(callsign).inputs.length > 0, "сообщение у процесса"), st.proc(callsign).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
      await until(() => st.kernel.sessions.get(callsign)?.state === state, `сессия ${state}`);
    });
  expect(got).toEqual(MACHINE_SAYS);
});
