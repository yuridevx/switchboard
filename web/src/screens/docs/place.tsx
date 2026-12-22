// Место проекта в середине экрана «Документы»: закреплённое, документы места, то, что лежит внутри, и сущности, которых сотни.
import { type EntityState, fixed, type KindDef, type MemoryDoc, type MemoryPart, PART_WORD, under } from "@sb/protocol";
import { useEffect, useMemo, useState } from "react";
import { useLocal } from "../../lib/local.ts";
import { ago } from "../../lib/time.ts";
import { listOf } from "./pages.tsx";
import { byPart, byState, DocRow, Line, ORDER, type Overview, parentOf, pathUp, stateWord, Tile, useDocs, useRank } from "./shared.tsx";

const Tiles = ({ list, kind, open }: { list: MemoryDoc[]; kind: KindDef | undefined; open: (e: MemoryDoc) => void }) => (
  <span className="etiles">{list.map((r) => <button key={r.id} type="button" className={`etile ${r.state}`} title={`${r.title}: ${stateWord(kind, r.state)}`} aria-label={r.title} onClick={() => open(r)} />)}</span>
);

/** Плитка словами: сколько документов в ряду и сколько из них не в порядке — словом состояния из устава. Читается без наведения. */
const Count = ({ list, kind }: { list: MemoryDoc[]; kind: KindDef | undefined }) => {
  const off = list.filter((r) => r.state === "bad").length;
  return <span className="ecount">{list.length > 0 && list.length}{off > 0 && <> · <b>{off} {stateWord(kind, "bad")}</b></>}</span>;
};

/** Сколько сущностей видно и без обзора: больше — сверху встаёт плитка состояний и отбор по состоянию. */
const MANY = 12;

/** Сущности самого места одной карточкой: строки — сначала те, что требуют внимания. Когда их много, над строками плитка
 *  состояний одним взглядом и отбор по состоянию словами устава; когда мало — только строки. */
function EntityList({ rows, kind }: { rows: MemoryDoc[]; kind: KindDef }) {
  const t = useDocs();
  const [only, setOnly] = useState<EntityState | null>(null);
  useEffect(() => setOnly(null), [kind.name]);
  const present = ORDER.filter((s) => rows.some((r) => r.state === s)), many = rows.length > MANY;
  const shown = (only && many ? rows.filter((r) => r.state === only) : rows).slice(0, 300);
  const open = (e: MemoryDoc) => t.toPage(e.id, shown.map((r) => r.id));
  return (
    <div className="elist" data-kind={kind.name}>
      {many && (
        <div className="ehere">
          <Tiles list={rows} kind={kind} open={open} />
          {present.length > 1 && (
            <nav className="ctypes" role="tablist" aria-label="Состояние">
              <button type="button" role="tab" aria-selected={!only} onClick={() => setOnly(null)}>Все</button>
              {present.map((s) => <button key={s} type="button" role="tab" aria-selected={only === s} onClick={() => setOnly(s)}><Tile state={s} /> {stateWord(kind, s)}</button>)}
            </nav>
          )}
        </div>
      )}
      {/* каждый документ — строкой с превью своей страницы, как документы места */}
      <section className="drows">
        {shown.map((r) => (
          <DocRow key={r.id} doc={r} attrs={{ "data-entity": r.id }} open={() => open(r)} mark={<Tile state={r.state} />}>
            <span className="vkind">{stateWord(kind, r.state)}</span>
            <span className="fwhen">{r.at ? ago(r.at) : ""}</span>
          </DocRow>
        ))}
        {rows.length > 300 && !only && <span className="muted">и ещё {rows.length - 300}</span>}
      </section>
    </div>
  );
}

/** Шапка места: путь мест над именем — по нему идут вверх. */
function Head({ up, title, about }: { up: string[]; title: string; /** что это за место — строкой из реестра */ about?: string | null }) {
  const t = useDocs();
  return (
    <header className="thead">
      {up.length > 0 && <nav className="tcrumbs" aria-label="Выше">{up.map((p) => <button key={p || "~"} type="button" onClick={() => t.toPlace(p)}>{t.titleOf(p)}</button>)}</nav>}
      <div className="thead-row"><h2>{title}</h2></div>
      {about && <p className="tdesc">{about}</p>}
    </header>
  );
}

/** Текст без разметки — для миниатюры. */
const bare = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^#+\s*/gm, "").replace(/\|[-| ]+\|/g, " ").replace(/[*`|]/g, " ").replace(/\s+/g, " ").trim();

/** Превью обзора: у списка — первое, что в нём сейчас стоит, у остальных — одна строка, что это. */
function TextThumb({ v }: { v: Overview }) {
  const t = useDocs();
  const spec = v.spec.view === "list" ? v.spec : undefined, listed = spec ? listOf(t, spec, v) : [];
  // список документов (эталоны на ревью) называет документы, список частей — сами части
  const word = (s: MemoryPart) => (spec?.thumbs ? t.rows.find((r) => r.id === s.doc)?.title ?? s.title : bare(s.title).slice(0, 110));
  return (
    <div className="vtext">
      {listed.length ? listed.slice(0, 7).map((s) => <p key={s.id} className={s.state}><i className="tmark ask" />{word(s)}</p>) : <p className="free">{v.about}</p>}
    </div>
  );
}

/** Документ или обзор места строкой: превью, имя с замком, если в нём есть закреплённое, описание одной строкой, вид
 *  и то, что требует внимания. */
function DocCard({ v }: { v: MemoryDoc }) {
  const t = useDocs();
  const on = t.said.filter((s) => s.doc === v.id), waits = on.filter((s) => s.state === "ask").length, broken = on.filter((s) => s.state === "bad").length;
  const view = t.views.find((x) => x.id === v.id);
  // превью перечитывается, когда в документе что-то закрепили или предложили
  return (
    <DocRow doc={v} cls={`vcard${v.state === "ask" ? " ask" : ""}`} attrs={{ "data-view": v.id }} open={() => t.toPage(v.id)} mark={on.some(fixed) && <span className="tlock" />} sub={v.about}
      fresh={on.map((s) => s.id + s.state).join()} thumb={view && <TextThumb v={view} />}>
      {waits > 0 && <span className="schip ask">ждут слова: {waits}</span>}
      {broken > 0 && <span className="schip bad">нарушено: {broken}</span>}
      <span className="vkind">{t.kindOf(v)}</span>
      <span className="fwhen">{v.at ? ago(v.at) : ""}</span>
    </DocRow>
  );
}

/** Место: что закреплено в его документах, сами документы и то, что лежит внутри. */
export function Place({ at }: { at: string }) {
  const t = useDocs(), rank = useRank();
  const [kindPick, setKind] = useLocal("docs.kind", "");
  const [tag, setTag] = useState("");
  // документы, которых сотни: плиткой и списком, сначала те, что требуют внимания
  const things = useMemo(() => t.rows.filter((r) => t.many(r.kind)).sort((a, b) => byState(a, b) || a.title.localeCompare(b.title, "ru")), [t.rows, t.kinds]); // eslint-disable-line react-hooks/exhaustive-deps
  const below = things.filter((e) => under(at, e.place));
  const present = t.kinds.filter((k) => below.some((e) => e.kind === k.name));
  const kind = (present.find((k) => k.name === kindPick) ?? present[0])?.name ?? "";
  const k = t.kinds.find((x) => x.name === kind);
  const ofKind = below.filter((e) => e.kind === kind);
  const tags = [...new Set(ofKind.flatMap((e) => e.tags ?? []))].sort((a, b) => a.localeCompare(b, "ru"));
  const tagOn = tags.includes(tag) ? tag : "";
  const shown = tagOn ? ofKind.filter((e) => e.tags?.includes(tagOn)) : ofKind;
  const kids = t.places.filter((g) => parentOf(g.path) === at);
  const here = shown.filter((e) => e.place === at);
  const docs = [...t.rows.filter((r) => !t.many(r.kind) && r.place === at).sort((a, b) => rank(a) - rank(b)), ...t.views.filter((v) => v.place !== "" && v.place === at)];
  // целиком закреплённый документ виден замком на своей карточке; строками стоят части
  const own = t.said.filter((s) => s.place === at && !s.whole && !t.many(t.rows.find((r) => r.id === s.doc)?.kind ?? "")).sort(byPart);
  const up = at ? ["", ...pathUp(at).slice(0, -1)] : [];
  // закреплённое выше действует и здесь: по знаку на место — от ближнего к проекту, состояния плиткой
  const ups = [...up].reverse().map((place) => [place, t.said.filter((s) => s.place === place && !s.whole).sort(byPart)] as const).filter(([, held]) => held.length);
  const docOf = (s: MemoryPart) => t.rows.find((r) => r.id === s.doc);
  const head = <Head up={up} title={t.titleOf(at)} about={t.places.find((g) => g.path === at)?.about} />;
  return (
    <div className="scroll thub" data-at={at || "~"}>
      {head}

      {/* закреплённое места: части его документов — что ждёт слова и что закреплено; строка открывает свой документ и показывает
          часть на его странице; что закреплено выше и действует здесь — знаками состояний */}
      <div className="gist here" role="list" aria-label="Закреплено здесь">
        {own.map((s) => <Line key={s.id} s={s} open={() => t.toPage(s.doc, undefined, s.id)} where={{ title: docOf(s)?.title ?? s.doc, go: () => t.toPage(s.doc, undefined, s.id) }} />)}
        {(ups.length > 0 || !own.length) && (
          <div className="tups">
            <span className="tnone">{own.length ? "Сверху действует" : ups.length ? "Здесь ничего не закреплено. Сверху действует" : "Здесь ничего не закреплено"}</span>
            {ups.map(([place, held]) => (
              <button key={place || "~"} type="button" data-up={place || "~"} onClick={() => t.toPlace(place)}>
                {t.titleOf(place)}
                <span className="etiles">{held.map((s) => <i key={s.id} className={`etile ${s.state}`} title={`${s.title}: ${PART_WORD[s.state]}`} />)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {docs.length > 0 && <div className="drows tdocs" role="list" aria-label="Документы места">{docs.map((v) => <DocCard key={v.id} v={v} />)}</div>}

      {present.length > 0 && (
        <div className="tpick">
          {present.length > 1 ? (
            <nav className="ctypes" role="tablist" aria-label="Вид">
              {present.map((x) => <button key={x.name} type="button" role="tab" aria-selected={kind === x.name} onClick={() => setKind(x.name)}>{x.title}</button>)}
            </nav>
          ) : <h3 className="tkind">{k?.title}</h3>}
          {tags.length > 0 && <nav className="ttags" aria-label="Тег">{tags.map((x) => <button key={x} type="button" aria-pressed={tagOn === x} onClick={() => setTag(tagOn === x ? "" : x)}>{x}</button>)}</nav>}
        </div>
      )}
      {kids.length > 0 && (
        <section className="tkids" aria-label="Внутри">
          {kids.map((g) => {
            const place = g.path, held = t.said.filter((s) => under(place, s.place)), mine = shown.filter((e) => under(place, e.place));
            return (
              <div key={place} className="egroup" data-group={place}>
                <button type="button" className="tkid" onClick={() => t.toPlace(place)}>
                  <span className="trunc">{g.title}</span>
                  {held.some((s) => s.state === "bad") && <i className="tmark bad" />}
                  {held.some((s) => s.state === "ask") && <i className="tmark ask" />}
                  {held.some(fixed) && <span className="tlock" />}
                </button>
                <Count list={mine} kind={k} />
                <Tiles list={mine} kind={k} open={(e) => t.toPage(e.id, mine.map((r) => r.id))} />
              </div>
            );
          })}
        </section>
      )}
      {here.length > 0 && k && <EntityList rows={here} kind={k} />}
    </div>
  );
}
