import { statSync } from "node:fs";
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/** Доля набора (--shard): файлы от большого к меньшему раздаются долям по одному. Сам vitest делит по хэшу имени — долгие сходились в одной. */
class Dealt extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!, size = new Map(files.map((f) => [f, statSync(f.moduleId).size]));
    return files.sort((a, b) => size.get(b)! - size.get(a)! || (a.moduleId < b.moduleId ? -1 : 1)).filter((_, i) => i % count === index - 1);
  }
}

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.test.jsonc" } })],
  test: { include: ["src/**/*.test.ts"], testTimeout: 20_000, sequence: { sequencer: Dealt } },
});
