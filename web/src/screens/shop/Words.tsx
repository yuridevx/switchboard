// Текст, который написали сессии, — глазами человека: ссылка и тикет нажимаются, запрос — своим номером, час по Гринвичу — часом человека.
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { ticketPath } from "../../session/index.ts";

const PART = /(https?:\/\/[^\s)»"',]+)|\b([\w.-]+\/[\w.-]+)#(\d+)|\b([a-z0-9]+-w\d+)\b|\b(\d{1,2}):(\d{2}) ?UTC\b/g;
const local = (h: string, m: string) => new Date(Date.UTC(2026, 0, 1, Number(h), Number(m))).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
export function Words({ text }: { text: string }) {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(PART)) {
    const [all, url, repo, pr, id, h, min] = m;
    out.push(text.slice(at, m.index)); at = m.index + all.length;
    out.push(url ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a> : repo ? <a href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">№ {pr}</a> : id ? <Link to={ticketPath(id)} data-ticket={id}>{id.split("-").at(-1)}</Link> : local(h!, min!));
  }
  out.push(text.slice(at));
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}
