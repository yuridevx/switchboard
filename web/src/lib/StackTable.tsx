// Таблица экранов: рамка, шапка и вид на телефоне, где строка складывается столбиком, а ячейку подписывает её data-l.
import { Table, type TableProps, type TableThProps } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

/** Числовая колонка шапки. */
export const right = (children: string): TableThProps => ({ children, ta: "right" });

/** head — слова колонок или их свойства; wrap — стиль рамки; children — строки Table.Tr. */
export function StackTable({ head, wrap, children, ...table }: Omit<TableProps, "children"> & { head?: Array<string | TableThProps>; wrap?: CSSProperties; children: ReactNode }) {
  return (
    <div className="table-wrap" style={wrap}>
      <Table horizontalSpacing="md" className="stack" {...table}>
        {head && <Table.Thead><Table.Tr>{head.map((h, i) => <Table.Th key={i} {...(typeof h === "string" ? { children: h } : h)} />)}</Table.Tr></Table.Thead>}
        <Table.Tbody>{children}</Table.Tbody>
      </Table>
    </div>
  );
}
