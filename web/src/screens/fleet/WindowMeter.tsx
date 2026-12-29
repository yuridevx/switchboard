// Индикатор окна — один рисунок полосы на экранах «Ресурсы» и «План». Дорожка — само окно на оси времени (у недели — семь дней); заливка — потрачено;
// отметка с треугольником — сейчас (у недели на «Ресурсах» — черта темпа службы); янтарная зона от заливки — недобор: сгорит, если не взять;
// красное — только выбранное окно; пунктирная зона у правого края — запас Fable. Числа — от службы: индикатор их только рисует.
import type { Channel } from "@sb/protocol";

export const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;

export function WindowMeter({ used, full, mark, lagTo, reserve = 0, channel, off, days, small, word }: {
  /** потрачено, доля окна */ used: number;
  /** окно выбрано и закрывает канал — слово службы */ full?: boolean;
  /** где стоит отметка, доля окна; нет — отметки нет */ mark?: number;
  /** докуда считается недобор, доля окна; нет — недобора у окна нет */ lagTo?: number;
  /** запас Fable, доля окна — число службы */ reserve?: number;
  channel: Channel; /** канал выключен */ off?: boolean; /** неделя: семь дней на дорожке */ days?: boolean; /** малый — пять часов и остаток пула */ small?: boolean;
  /** что это, словами — для чтения с экрана */ word: string;
}) {
  const lag = !full && lagTo !== undefined ? Math.max(0, lagTo - used) : 0, behind = lag > 0.005;
  return (
    <span className={`mt${small ? " small" : ""}${days ? " days" : ""}${full ? " shut" : ""}${off ? " off" : ""}`} role="img" aria-label={word} data-ch={channel} data-behind={behind ? "" : undefined}>
      <i className="mt-fill" style={{ width: pct(used) }} />
      {behind && <i className="mt-lag" style={{ left: pct(used), width: pct(lag) }} />}
      {!full && reserve > 0.005 && <i className="mt-reserve" style={{ width: pct(reserve) }} />}
      {!full && mark !== undefined && <i className="mt-now" style={{ left: pct(mark) }} />}
    </span>
  );
}
