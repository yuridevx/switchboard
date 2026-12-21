// Выбор модели: один список на всю страницу — каталог Claude и каталоги провайдеров флота, как их отдала служба ключей.
// Поиск — правило «слова → модели» из договора; закреплённые — сверху. Выбор называет сразу провайдера и точную модель: имя каталога — оно же имя в документе сессии.
import { CLAUDE, effortsOf, findModels, GEMINI, isProvider, keysList, keysModels, KINDS, type Model, type Offer as Found } from "@sb/protocol";
import { InputBase, Popover, TextInput } from "@mantine/core";
import { IconPin, IconPinFilled, IconSearch } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { useCall, useMyPrefs } from "../common.tsx";
import { kilo } from "./time.ts";
import { familyWord } from "./ModelIcon.tsx";
import "./model-picker.css";

/** Модель в списке: провайдер (claude или имя ключа флота), имя каталога, название и семейство из каталога; group — заголовок группы. */
/** efforts и line — как в каталоге: уровни модели параметром либо её место в линии Antigravity. */
export type Offer = Found & { group: string; label: string; window?: number; efforts?: string[]; line?: Model["line"] };
export const offerId = (o: { key: string; model: string }) => `${o.key}/${o.model}`;
/** Закреплённые модели — личная настройка: одна на всех устройствах человека. */
export const PINS = "models.pins";
const providerWord = (key: string) => (key === CLAUDE ? "Claude" : key === GEMINI ? "Gemini" : key);

/** Каталоги → список: порядок — как отдали провайдеры; группа — провайдер и семейство модели на странице. */
export function offersOf(catalogs: Array<{ key: string; models: Model[] }>): Offer[] {
  return catalogs.flatMap(({ key, models }) => models.map((m): Offer => ({
    key, model: m.id, ...(m.name ? { name: m.name } : {}),
    // группа — провайдер и семейство страницы (слово набора значков в имени модели); слова нет — модели провайдера идут одной группой
    group: familyWord(m.id) ? `${providerWord(key)} · ${familyWord(m.id)}` : providerWord(key), label: m.line?.name ?? m.name ?? m.id, ...(m.window ? { window: m.window } : {}),
    ...(m.efforts ? { efforts: m.efforts } : {}), ...(m.line ? { line: m.line } : {}),
  })));
}

/** Что показать: подходящие словам, закреплённые — первыми, остальные — по группам в порядке каталога. */
export function arrange(offers: Offer[], q: string, pins: string[]): { pinned: Offer[]; groups: Array<{ group: string; list: Offer[] }> } {
  // линия Antigravity — одна строка списка: её уровни выбирает «Усилие», а не список моделей
  const shown = (findModels(q, offers) as Offer[]).filter((o, i, all) => !o.line || all.findIndex((x) => x.key === o.key && x.line?.name === o.line!.name) === i);

  const rest = shown.filter((o) => !pins.includes(offerId(o)));
  return { pinned: shown.filter((o) => pins.includes(offerId(o))), groups: [...new Set(rest.map((o) => o.group))].map((group) => ({ group, list: rest.filter((o) => o.group === group) })) };
}

/** Все модели флота: каталог Claude — если у флота есть аккаунт Claude — и каталог каждого провайдера. */
export function useOffers(): Offer[] {
  const keys = useCall(keysList, {});
  const rows = keys.data?.keys ?? [];
  // провайдеры списка: аккаунты флота одного вида — один провайдер с общим каталогом (claude, gemini); ключ провайдера — сам себе провайдер
  const names = [...KINDS.filter((kind) => rows.some((k) => k.protocol === kind)), ...rows.filter((k) => isProvider(k.protocol)).map((k) => k.name)];
  const lists = useQueries({ queries: names.map((name) => ({ queryKey: ["keys.models", { name }], queryFn: () => api.call(keysModels, { name }), retry: false, staleTime: 60_000 })) });
  return offersOf(names.map((key, i) => ({ key, models: lists[i]?.data?.models ?? [] })));
}

/** Имя модели для человека: название из каталога, иначе имя каталога. model — имя из документа сессии или из ответа модели. */
export const offerWord = (offers: Offer[], model?: string) => (model ? (offers.find((o) => o.model === model)?.label ?? model) : "модель не выбрана");
/** То же — по прочитанным каталогам флота: имя встаёт, когда каталог ответил. */
export function useModelWord(): (model?: string) => string {
  const offers = useOffers();
  return (model) => offerWord(offers, model);
}

export function ModelPicker({ value, onPick, face, title, field, loud, ask }: { value?: { key?: string; model?: string }; onPick(o: Offer): void; /** что стоит на кнопке */ face: ReactNode; title?: string; /** поле формы, а не значение ряда */ field?: boolean; /** отвечает не та модель, что выбрана */ loud?: boolean; /** «/model слова» из поля ввода: открыть список с этим поиском */ ask?: { n: number; q: string } }) {
  const offers = useOffers();
  const prefs = useMyPrefs();
  const pins = (prefs.values[PINS] as string[] | undefined) ?? [];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  // «/model» из поля ввода: кнопка модели в ряду может быть прокручена за край — список открывается у видимой кнопки
  useEffect(() => { if (ask) (button.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" }), setQ(ask.q), setOpen(true)); }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const { pinned, groups } = arrange(offers, q, pins);
  const first = pinned[0] ?? groups[0]?.list[0];
  // линия: уровень прежней модели, если он у линии есть; иначе — уровень линии по умолчанию (main), его нет — первая модель линии
  const level = offers.find((x) => x.key === (value?.key ?? CLAUDE) && x.model === value?.model)?.line?.level;
  const same = (o: Offer, ok: (x: Offer) => boolean) => offers.find((x) => x.key === o.key && x.line?.name === o.line!.name && ok(x));
  const pick = (o: Offer) => (onPick((o.line && (same(o, (x) => x.line!.level === level) ?? same(o, (x) => !!x.line!.main))) || o), setOpen(false), setQ(""));
  const row = (o: Offer, withProvider: boolean) => {
    const id = offerId(o), on = pins.includes(id);
    const cur = !!value?.model && (value.key ?? CLAUDE) === o.key && (value.model === o.model || (!!o.line && offers.some((x) => x.key === o.key && x.model === value.model && x.line?.name === o.line!.name)));
    return (
      <div key={id} className={`mp-row${cur ? " cur" : ""}`} role="option" aria-selected={cur} data-offer={id}>
        <button type="button" className="mp-pick" onClick={() => pick(o)}>
          <span className="trunc">{o.label}</span>
          {withProvider && <span className="mp-note">{providerWord(o.key)}</span>}
          {o.window !== undefined && <span className="mp-note">{kilo(o.window)}</span>}
        </button>
        <button type="button" className="mp-pin" aria-pressed={on} aria-label={`${on ? "Открепить" : "Закрепить"} ${o.label}`} title={on ? "Открепить" : "Закрепить"} onClick={() => prefs.save(PINS, on ? pins.filter((p) => p !== id) : [...pins, id])}>{on ? <IconPinFilled size={14} /> : <IconPin size={14} />}</button>
      </div>
    );
  };
  return (
    <Popover opened={open} onChange={setOpen} position={field ? "bottom-start" : "top-start"} width={380} withinPortal trapFocus shadow="md">
      <Popover.Target>
        {field
          ? <InputBase component="button" type="button" label="Модель" pointer onClick={() => setOpen(!open)} aria-haspopup="listbox">{face}</InputBase>
          : <button ref={button} type="button" className={`docval${loud ? " loud" : ""}`} aria-label="Модель" aria-haspopup="listbox" aria-expanded={open} title={title ?? "Модель"} onClick={() => setOpen(!open)}>{face}</button>}
      </Popover.Target>
      <Popover.Dropdown p={6}>
        <TextInput size="xs" autoFocus aria-label="Найти модель" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && first) (e.preventDefault(), pick(first)); }} />
        <div className="mp-list" role="listbox" aria-label="Модели">
          {pinned.map((o) => row(o, true))}
          {pinned.length > 0 && groups.length > 0 && <div className="mp-rule" role="separator" />}
          {groups.map(({ group, list }) => [<div key={"g" + group} className="mp-group">{group}</div>, ...list.map((o) => row(o, false))])}
          {!first && <div className="mp-none">Такой модели нет</div>}
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Уровни усилия модели сессии — по каталогу её провайдера, правилом договора effortsOf. */
export function useEfforts(key: string | undefined, model: string | undefined): Array<{ level: string; model: string }> {
  const offers = useOffers();
  const k = key ?? CLAUDE;
  return model ? effortsOf(offers.filter((o) => o.key === k).map((o) => ({ id: o.model, ...(o.efforts ? { efforts: o.efforts } : {}), ...(o.line ? { line: o.line } : {}) })), model) : [];
}
