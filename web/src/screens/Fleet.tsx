// «Флот»: аккаунты, машины, выпуски, инциденты. Сами вкладки — в папке fleet/.
import { TabsPage } from "../lib/TabsPage.tsx";
import { Accounts } from "./fleet/Accounts.tsx";
import { Machines } from "./fleet/Machines.tsx";
import { Releases } from "./fleet/Releases.tsx";

export function Fleet() {
  return <TabsPage title="Флот" base="/fleet" tabs={[["accounts", "Ресурсы", () => <Accounts part="accounts" />], ["plan", "План", () => <Accounts part="plan" />], ["providers", "Провайдеры", () => <Accounts part="providers" />], ["history", "История", () => <Accounts part="history" />], ["machines", "Машины", () => <Machines />], ["releases", "Выпуски", () => <Releases />]]} />;
}
