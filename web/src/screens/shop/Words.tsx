// Текст, который написали сессии, — глазами человека: ссылка, запрос и тикет нажимаются, час по Гринвичу — часом человека, вместе с днём.
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { day, hhmm } from "../../lib/time.ts";
import { ticketPath } from "../../session/index.ts";

const MONTH = ["янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
export const URL_AT = /https?:\/\/[^\s)»"',]*[^\s)»"',.;:!?]/g;
const PART = /(https?:\/\/[^\s)»"',]*[^\s)»"',.;:!?])|\b([\w.-]+\/[\w.-]+)#(\d+)|(?<![\w-])([a-z0-9]+-w\d+)\b|(?:\b(\d{4})-(\d\d)-(\d\d)[ T]|\b(\d{1,2}) (янв(?:аря)?|фев(?:раля)?|мар(?:та)?|апр(?:еля)?|ма[йя]|июн[ья]?|июл[ья]?|авг(?:уста)?|сен(?:т(?:ября)?)?|окт(?:ября)?|ноя(?:б(?:ря)?)?|дек(?:абря)?)\.?,? )?\b(\d{1,2}):(\d{2}) ?(?:UTC|Z)\b/g;
/** Час по Гринвичу — местным: ночью сменится и день, поэтому дата переводится вместе с часом; даты не было — только час. */
function local(y?: string, mo?: string, d?: string, dd?: string, mm?: string, h = "0", min = "0"): string {
  const now = new Date(), month = mo ? Number(mo) - 1 : mm ? MONTH.findIndex((x) => mm.startsWith(x)) : now.getUTCMonth(), at = Date.UTC(Number(y ?? now.getUTCFullYear()), month, Number(d ?? dd ?? now.getUTCDate()), Number(h), Number(min));
  return `${d || dd ? `${day(at)} ` : ""}${hhmm(at)}`;
}
export function Words({ text }: { text: string }) {
  const out: ReactNode[] = []; let at = 0;
  for (const m of text.matchAll(PART)) {
    const [all, url, repo, pr, id, y, mo, d, dd, mm, h, min] = m;
    out.push(text.slice(at, m.index)); at = m.index + all.length;
    out.push(url ? <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a> : repo ? <a href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">№ {pr}</a> : id ? <Link to={ticketPath(id)} data-ticket={id}>{id.split("-").at(-1)}</Link> : local(y, mo, d, dd, mm, h, min));
  }
  return <>{[...out, text.slice(at)].map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}
