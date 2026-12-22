// Отрисованный Markdown — один вход для ленты, файлов и дока. Сама разметка — отдельным куском сборки: грузится по первому показу, до него стоит текст.
import { lazy, Suspense } from "react";

export const Markdown = lazy(() => import("./Markdown.tsx"));
export const Md = ({ text }: { text: string }) => <Suspense fallback={<div className="md" style={{ whiteSpace: "pre-wrap" }}>{text}</div>}><Markdown text={text} /></Suspense>;
