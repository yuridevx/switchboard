// Отрисованный Markdown — один вход для ленты, файлов и дока. Сама разметка — отдельным куском сборки. Он едет вместе со страницей, раньше первого
// ответа истории: текст, сменившийся разметкой на глазах, двигал бы ленту. Куска ещё нет — стоит текст.
import { type ComponentType, Suspense, useState } from "react";
import { lazyPart } from "../lib/chunk.tsx";

const Plain = ({ text }: { text: string }) => <div className="md" style={{ whiteSpace: "pre-wrap" }}>{text}</div>;
const load = () => import("./Markdown.tsx");
export const Markdown = lazyPart(load, Plain);
let ready: ComponentType<{ text: string }> = Markdown;
// не пришёл — первый же текст попросит его снова
void Promise.allSettled([load()]).then(([m]) => { if (m.status === "fulfilled") ready = m.value.default; });
export const Md = ({ text }: { text: string }) => {
  // чем начали рисовать, тем и рисуется: смена посреди показа закрыла бы раскрытое в тексте
  const [View] = useState(() => ready);
  return <Suspense fallback={<Plain text={text} />}><View text={text} /></Suspense>;
};
/** Схема. Её куска нет — остаётся текст, как у схемы, которая не разобралась. */
export const Mermaid = lazyPart(() => import("./Mermaid.tsx"), ({ code }) => <pre>{code}</pre>);
