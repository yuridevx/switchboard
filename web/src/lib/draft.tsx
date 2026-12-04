// Черновик формы настроек: в нём только правки человека. Пока правок нет, форма показывает ответ флота из кэша чтений —
// пришёл кадр «изменилось», форма обновилась. Своя копия ответа у формы была бы слепком: «Сохранить» затёрло бы чужую правку.
import { Button, Group, Text } from "@mantine/core";
import { useState } from "react";

type Draft<T> = {
  mine: T;
  /** ответ флота, от которого человек начал править; у записанного черновика — ответ, поверх которого он записан */
  base: T | undefined;
  /** запись ушла и принята: черновик показывается, пока флот не ответил новым */
  sent?: true;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function useDraft<T>(fleet: T | undefined) {
  const [held, hold] = useState<Draft<T> | null>(null);
  const draft = held?.sent && !same(held.base, fleet) ? null : held;
  const dirty = !!draft && !draft.sent && !same(draft.mine, fleet);
  return {
    /** что показывает форма: правки человека, без них — ответ флота */
    value: draft ? draft.mine : fleet,
    /** у человека есть незаписанные правки */
    dirty,
    /** правки есть, а настройка на флоте уже не та, от которой человек начал: запись ждёт его выбора */
    moved: dirty && !same(draft.base, fleet),
    edit: (mine: T) => hold({ mine, base: draft && !draft.sent ? draft.base : fleet }),
    /** взять новое: правки человека убраны */
    drop: () => hold(null),
    /** запись принята флотом */
    sent: () => hold((d) => d && { mine: d.mine, base: fleet, sent: true }),
  };
}

/** Строка выбора: настройка сменилась на флоте, пока человек правил. Молча его черновик не пишется. */
export function Moved({ take, keep }: { /** взять новое с флота */ take: () => void; /** записать своё поверх */ keep: () => void }) {
  return (
    <Group gap="xs" role="alert">
      <Text size="sm" c="orange">Настройка изменилась на флоте</Text>
      <Button size="xs" variant="default" onClick={take}>Взять новое</Button>
      <Button size="xs" onClick={keep}>Записать своё</Button>
    </Group>
  );
}
