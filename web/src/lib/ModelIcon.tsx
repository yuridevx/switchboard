// Значок модели — по семейству, а не по версии: слово семейства стоит в имени модели (claude-opus-5-5 → Opus, gpt-6.2-astra → Astra).
// Подходит ли слово модели, считает правило договора (modelFits); у страницы — только набор «слово — значок». У модели без слова из
// набора — общий значок.
import { IconAnchor, IconAtom, IconBallpen, IconBolt, IconBulb, IconCpu, IconDiamond, IconFeather, IconFish, IconLeaf, IconLetterK, IconMoon, IconMusic, IconSparkles, IconStar, IconSun, IconWand, IconWorld } from "@tabler/icons-react";
import { modelFits, modelName } from "@sb/protocol";

/** Слова → значок. Порядок важен: шлюз (orca, deepseek) узнаётся раньше слова модели за ним. */
const MARKS: Array<[word: string, title: string, mark: typeof IconSun]> = [
  ["orca", "Orca", IconFish], ["deepseek", "DeepSeek", IconAnchor],
  ["fable", "Fable", IconFeather], ["opus", "Opus", IconMusic], ["sonnet", "Sonnet", IconBallpen], ["haiku", "Haiku", IconLeaf],
  ["astra", "Astra", IconStar], ["sol", "Sol", IconSun], ["luna", "Luna", IconMoon], ["terra", "Terra", IconWorld],
  ["neon", "Neon", IconBulb], ["carbon", "Carbon", IconDiamond], ["hydrogen", "Hydrogen", IconAtom],
  ["k3 flash", "K3 Flash", IconBolt], ["k3 pro", "K3 Pro", IconLetterK], ["k3", "K3", IconLetterK], ["kimi", "Kimi", IconLetterK],
  ["wonder", "Muse Wonder", IconWand], ["spark", "Muse Spark", IconSparkles],
];
const markOf = (model: string) => MARKS.find(([word]) => modelFits(word, model));

/** Имя семейства на странице — по слову набора в имени модели; слова нет — undefined. */
export const familyWord = (model: string): string | undefined => markOf(model)?.[1];

/** Значок семейства модели с её именем в подсказке; word — имя рядом словами (у субагента в ленте). */
export function ModelIcon({ model, word, size = 13 }: { model?: string; word?: boolean; size?: number }) {
  if (!model) return null;
  const mark = markOf(model), Mark = mark?.[2] ?? IconCpu;
  return <span className="modelmark" data-family={mark?.[1] ?? ""} title={modelName(model)} role="img" aria-label={`модель ${modelName(model)}`}><Mark size={size} stroke={1.7} />{word && <span>{modelName(model)}</span>}</span>;
}
