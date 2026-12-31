// Текст, который написали сессии, — глазами человека: ссылка, запрос, тикет и дело нажимаются, час по Гринвичу — часом человека, вместе с днём.
import { workPath } from "@sb/protocol";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { localWord } from "../../lib/time.ts";

export const URL_AT = /https?:\/\/[^\s)»"',]*[^\s)»"',.;:!?]/g;
const PART = /(https?:\/\/[^\s)»"',]*[^\s)»"',.;:!?])|\b([\w.-]+\/[\w.-]+)#(\d+)|(?<![\w-])([a-z0-9]+-[wy]\d+)\b/g;
export function Words({ text }: { text: string }) {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(PART)) {
    const [all, url, repo, pr, id] = m;
    // час внутри самой ссылки — часть её адреса
    out.push(localWord(text.slice(at, m.index))); at = m.index + all.length;
    out.push(url ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a> : repo ? <a href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">№ {pr}</a> : <Link to={workPath(id)} data-ticket={id}>{id.split("-").at(-1)}</Link>);
  }
  return <>{[...out, localWord(text.slice(at))].map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}
