// Отрисованный Markdown — один вход для ленты, файлов и дока. Сама разметка — отдельным куском сборки: грузится по первому показу, до него стоит текст.
import { Suspense } from "react";
import { lazyPart } from "../lib/chunk.tsx";

const Plain = ({ text }: { text: string }) => <div className="md" style={{ whiteSpace: "pre-wrap" }}>{text}</div>;
export const Markdown = lazyPart(() => import("./Markdown.tsx"), Plain);
export const Md = ({ text }: { text: string }) => <Suspense fallback={<Plain text={text} />}><Markdown text={text} /></Suspense>;
/** Схема. Её куска нет — остаётся текст, как у схемы, которая не разобралась. */
export const Mermaid = lazyPart(() => import("./Mermaid.tsx"), ({ code }) => <pre>{code}</pre>);
