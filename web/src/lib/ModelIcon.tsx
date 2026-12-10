// Значок модели: по одному на имя модели, которое человек различает в списке, — Fable, Opus, Neon, Sol, Astra. У прочих моделей значка нет.
import { IconBulb, IconFeather, IconMusic, IconStar, IconSun } from "@tabler/icons-react";
import { modelName } from "@sb/protocol";

const MARKS: Array<[RegExp, typeof IconSun]> = [[/fable/i, IconFeather], [/opus/i, IconMusic], [/neon/i, IconBulb], [/sol\b/i, IconSun], [/astra/i, IconStar]];

/** Значок модели с её именем в подсказке; word — имя рядом словами (у субагента в ленте). */
export function ModelIcon({ model, word, size = 13 }: { model?: string; word?: boolean; size?: number }) {
  if (!model) return null;
  const Mark = MARKS.find(([re]) => re.test(model))?.[1];
  if (!Mark && !word) return null;
  return <span className="modelmark" title={modelName(model)} role="img" aria-label={`модель ${modelName(model)}`}>{Mark && <Mark size={size} stroke={1.7} />}{word && <span>{modelName(model)}</span>}</span>;
}
