// Ход подъёма — строками с лампой: что ждёт, идёт, сделано и не вышло. Один на «Поднять» и «Пожар».
import { Text } from "@mantine/core";
import type { ReactNode } from "react";

export type Progress = "wait" | "run" | "done" | "failed";
const LAMP: Record<Progress, string> = { wait: "off", run: "busy", done: "idle", failed: "failed" };

export const Course = ({ label, steps }: { label: string; steps: Array<{ key: string | number; state: Progress; what: ReactNode; why?: string }> }) => (
  <div className="steps" role="status" aria-label={label}>
    {steps.map((s) => <div key={s.key} className="step"><span className={`lamp ${LAMP[s.state]}`} /><span style={{ minWidth: 0 }}>{s.what}{s.why && <Text size="sm" c="red">{s.why}</Text>}</span></div>)}
  </div>
);
