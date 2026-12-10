// Значок модели — по семейству, а не по версии: слово семейства стоит в имени модели (claude-opus-5-5 → Opus, gpt-6.2-astra → Astra).
// Семейства — те, на которых шли вызовы флота; у модели незнакомого семейства — общий значок.
import { IconAnchor, IconAtom, IconBallpen, IconBulb, IconCpu, IconDiamond, IconFeather, IconFish, IconLeaf, IconMoon, IconMusic, IconSparkles, IconStar, IconSun, IconWand, IconWorld } from "@tabler/icons-react";
import { modelName } from "@sb/protocol";

/** Семейство → значок. Порядок важен: шлюз (orca, deepseek) узнаётся раньше слова модели за ним. */
const MODEL_FAMILIES: Array<[family: string, re: RegExp, mark: typeof IconSun]> = [
  ["Orca", /orca/i, IconFish], ["DeepSeek", /deepseek/i, IconAnchor],
  ["Fable", /fable/i, IconFeather], ["Opus", /opus/i, IconMusic], ["Sonnet", /sonnet/i, IconBallpen], ["Haiku", /haiku/i, IconLeaf],
  ["Astra", /astra/i, IconStar], ["Sol", /-sol\b/i, IconSun], ["Luna", /luna/i, IconMoon], ["Terra", /terra/i, IconWorld],
  ["Neon", /neon/i, IconBulb], ["Carbon", /carbon/i, IconDiamond], ["Hydrogen", /hydrogen/i, IconAtom],
  ["Muse Wonder", /wonder/i, IconWand], ["Muse Spark", /spark/i, IconSparkles],
];

/** Семейство модели по её имени; незнакомое — undefined. */
export const modelFamily = (model: string): string | undefined => MODEL_FAMILIES.find(([, re]) => re.test(model))?.[0];

/** Значок семейства модели с её именем в подсказке; word — имя рядом словами (у субагента в ленте). */
export function ModelIcon({ model, word, size = 13 }: { model?: string; word?: boolean; size?: number }) {
  if (!model) return null;
  const family = modelFamily(model);
  const Mark = MODEL_FAMILIES.find(([name]) => name === family)?.[2] ?? IconCpu;
  return <span className="modelmark" data-family={family ?? ""} title={modelName(model)} role="img" aria-label={`модель ${modelName(model)}`}><Mark size={size} stroke={1.7} />{word && <span>{modelName(model)}</span>}</span>;
}
