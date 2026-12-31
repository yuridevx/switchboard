// Журнал флота (ledger): события людей и машин.
import { Done, request, z } from "../define.ts";

export const LedgerEvent = z.object({ id: z.string(), at: z.number(), what: z.string(), who: z.string(), machine: z.string().optional(), callsign: z.string().optional(), text: z.string().optional(), data: z.unknown().optional(), trace: z.string().optional() });
export type LedgerEvent = z.infer<typeof LedgerEvent>;
export const ledgerAdd = request("ledger.add", {
  owner: "ledger", target: "service",
  input: z.object({ what: z.string(), machine: z.string().optional(), callsign: z.string().optional(), text: z.string().optional(), data: z.unknown().optional() }), output: Done,
});
export const ledgerRead = request("ledger.read", {
  owner: "ledger", target: "service", tool: "Журнал флота: выкладки, сессии открыты и убраны, обновления и сбои частей, заказанные компьютеры. what — начало имени события, machine — только по машине. cut: true — вошло не всё: дальше читай с before — временем последнего события.", example: {"what":"session.","limit":50}, reads: true, long: { list: "events" },
  // after — события новее этого времени, от старых к новым: подтягивание новых без перечитывания
  input: z.object({ before: z.number().optional(), after: z.number().optional(), limit: z.number().optional(), what: z.string().optional(), machine: z.string().optional() }),
  output: z.object({ events: z.array(LedgerEvent), cut: z.boolean() }),
});
