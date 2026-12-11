---
name: Очередь выкладки
description: Образец страницы записи — рисунок называет цвета страницы по имени
type: design
tags: [образец]
---
Образец для снимков страницы записи: общий рисунок в начале и секция с рисунком «сейчас — должно».

<svg viewBox="0 0 360 96" role="img">
  <g data-tip="Сборку ставит кодер."><rect x="10" y="24" width="96" height="44" rx="8"/><text x="58" y="51" text-anchor="middle">сборка</text></g>
  <path d="M106 46 H 132" data-tip="Сборка встаёт в очередь."/>
  <g data-tip="Очередь одна на весь флот."><rect x="132" y="24" width="96" height="44" rx="8" stroke="var(--blue)" stroke-width="2"/><text x="180" y="51" text-anchor="middle" fill="var(--blue)">очередь</text></g>
  <path d="M228 46 H 254" data-tip="Из очереди сборка идёт на флот."/>
  <g data-tip="На флот выкладывает только CI."><rect x="254" y="24" width="96" height="44" rx="8"/><text x="302" y="51" text-anchor="middle">флот</text></g>
</svg>

## 🟡 Очередь одна {#one-queue}

<svg viewBox="0 0 360 150" role="img">
  <g data-tip="Сейчас: две очереди, сборки обгоняют друг друга."><rect x="10" y="10" width="160" height="130" rx="10" fill="none" stroke="var(--bad)" stroke-width="2"/><text x="90" y="36" text-anchor="middle" fill="var(--bad)">сейчас</text><rect x="28" y="52" width="124" height="30" rx="6"/><text x="90" y="72" text-anchor="middle">очередь 1</text><rect x="28" y="92" width="124" height="30" rx="6"/><text x="90" y="112" text-anchor="middle">очередь 2</text></g>
  <g data-tip="Должно: одна очередь, порядок сборок один."><rect x="190" y="10" width="160" height="130" rx="10" fill="none" stroke="var(--go)" stroke-width="2"/><text x="270" y="36" text-anchor="middle" fill="var(--go)">должно</text><rect x="208" y="72" width="124" height="30" rx="6"/><text x="270" y="92" text-anchor="middle">одна очередь</text></g>
</svg>

- Сборки идут по одной.
- Порядок у всех один.

## Заметки

Черновик рабочего текста.
