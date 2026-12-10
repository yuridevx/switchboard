// Данные страницы «API» мока — весь нынешний договор запросов: каждый запрос со своим хозяином и схемами.
import { contract } from "@sb/protocol";
import { expect, test } from "vitest";
import { contractData } from "./contract-data";

test("данные страницы «API» несут каждый запрос договора с хозяином и схемой ввода", () => {
  const { requests } = JSON.parse(contractData()) as { requests: { name: string; owner: string; st?: string; input: object }[] };
  const want = contract.all().filter((d) => d.kind === "request");
  expect(requests.map((r) => `${r.owner}:${r.name}`)).toEqual(want.map((d) => `${d.owner}:${d.name}`));
  expect(requests.filter((r) => Object.keys(r.input).length === 0).map((r) => r.name)).toEqual([]);
  expect(requests.find((r) => r.name === "doc.say")?.st).toBe("say-human");
});
