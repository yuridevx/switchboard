// Снимок папки для точки: настоящий git во временной папке. Чьё: тикет w518 — журнал прода, «ambiguous argument refs/points/snap» у разных сессий.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bring, snapshot } from "../src/modules/points/git.ts";

let root = "", origin = "", repo = "";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sb-points-test-"));
  [origin, repo] = [join(root, "origin.git"), join(root, "repo")];
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, repo);
  git(repo, "checkout", "-q", "-B", "main");
  writeFileSync(join(repo, "a.txt"), "на remote\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-qm", "первый");
  git(repo, "push", "-q", "origin", "main");
  writeFileSync(join(repo, "a.txt"), "правка без коммита\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

describe("снимок папки точки", () => {
  it("сессии одной папки снимают её разом: каждая — с первого раза и со своим снимком; ссылок и правок в папке не остаётся", async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => snapshot(repo)));
    for (const [i, s] of all.entries()) {
      const file = join(root, `${i}.bundle`);
      writeFileSync(file, s!.bundle!);
      // в пакете один снимок — тот, что назван в сводке точки
      expect(git(repo, "bundle", "list-heads", file).split(" ")[0]).toBe(s!.summary.snap);
    }
    expect(git(repo, "for-each-ref", "refs/points")).toBe("");
    expect(git(repo, "status", "--porcelain")).toBe("M a.txt");
  });

  it("подъём: папка получает снимок из пакета; пакет прежней сборки, где ссылка звалась refs/points/snap, — тоже", async () => {
    const s = (await snapshot(repo))!;
    const old = join(root, "old.bundle");
    git(repo, "update-ref", "refs/points/snap", s.summary.snap!);
    git(repo, "bundle", "create", old, "refs/points/snap", "--not", "--remotes");
    for (const [name, bundle] of [["новый", s.bundle!], ["прежний", readFileSync(old)]] as const) {
      const dir = join(root, name);
      await bring(dir, s.summary, "empty", bundle);
      expect(readFileSync(join(dir, "a.txt"), "utf8").trim()).toBe("правка без коммита");
    }
  });
});
