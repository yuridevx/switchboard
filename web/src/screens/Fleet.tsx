// «Флот»: аккаунты, машины, профили, выпуски, инциденты. Сами вкладки — в папке fleet/.
import { Select, Tabs } from "@mantine/core";
import { NavLink, useNavigate, useParams } from "react-router";
import { useWide } from "../common.tsx";
import { Accounts } from "./fleet/Accounts.tsx";
import { Machines } from "./fleet/Machines.tsx";
import { Profiles } from "./fleet/Profiles.tsx";
import { Releases } from "./fleet/Releases.tsx";

export function TabsPage({ title, base, tabs, links }: { title: string; base: string; tabs: Array<[string, string, () => React.ReactNode]>; /** разделы, в которые входят с этой страницы: адрес, слово, значок */ links?: ReadonlyArray<readonly [string, string, React.ComponentType<{ size?: number; stroke?: number }>]> }) {
  const { tab } = useParams();
  const go = useNavigate();
  const now = tabs.find(([id]) => id === tab) ?? tabs[0];
  const wide = useWide();
  return (
    <div className="scroll">
      <div className="page">
        <div className="pagetop">
          <h1 style={{ fontSize: 20, margin: 0 }}>{title}</h1>
          {links && <nav className="pagelinks" aria-label="Ещё разделы">{links.map(([to, word, I]) => <NavLink key={to} to={to}><I size={18} stroke={1.6} />{word}</NavLink>)}</nav>}
        </div>
        {wide ? (
          <Tabs value={now[0]} onChange={(v) => v && go(`${base}/${v}`)}>
            <Tabs.List mb="md">{tabs.map(([id, word]) => <Tabs.Tab key={id} value={id}>{word}</Tabs.Tab>)}</Tabs.List>
          </Tabs>
        ) : (
          // на телефоне вкладки не помещаются в ряд: раздел выбирается из списка
          <Select mb="md" aria-label="Раздел" allowDeselect={false} data={tabs.map(([value, label]) => ({ value, label }))} value={now[0]} onChange={(v) => v && go(`${base}/${v}`)} />
        )}
        {now[2]()}
      </div>
    </div>
  );
}

export function Fleet() {
  return <TabsPage title="Флот" base="/fleet" tabs={[["accounts", "Аккаунты", () => <Accounts part="accounts" />], ["plan", "План", () => <Accounts part="plan" />], ["providers", "Провайдеры", () => <Accounts part="providers" />], ["history", "История", () => <Accounts part="history" />], ["machines", "Машины", () => <Machines />], ["profiles", "Профили", () => <Profiles />], ["releases", "Выпуски", () => <Releases />]]} />;
}
