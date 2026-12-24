// Договор платформы для служб: вход привязки (WorkerEntrypoint "Platform"). Службы знают платформу, платформа служб не знает.
import type { Frame, MachineRow, Project, Reply, SessionRow, Who } from "@sb/protocol";

/** Слушатель рассылки: Host машины, её Keeper или открытая страница флота. */
export type Audience = "host" | "keeper" | "page";

export interface PlatformApi {
  /** Флот заведён? Ответ — по списку флотов платформы; объект флота не трогается. Список не ответил — исключение, а не «нет». */
  exists(fleet: string): Promise<boolean>;
  /** Кто пришёл. as — позывной сессии при пропуске машины: машина говорит за свои сессии. Отказ — словом. */
  who(key: string, as?: string): Promise<Who | { error: "bad_key" | "forbidden"; why?: string }>;
  /** Запрос объекту флота (invite, passes, revoke, whoami, people.*, project.*, fleet.list, consent; redeem — who null, флот берётся из приглашения).
   *  consent: вход платформы сам сверяет описание клиента OAuth по его адресу; адреса возврата в нём нет — отказ bad_client. */
  fleetCall(fleet: string, who: Who | null, frame: Frame): Promise<Reply>;
  /** Кадр сессии, машине или keeper: объект машины отдаёт его Host или Keeper. С id — ждёт ответ; без id — null. Машина не на связи — отказ offline. */
  deliver(fleet: string, frame: Frame): Promise<Reply | null>;
  /** Кадр без адресата — названным слушателям флота: Host и Keeper каждой машины, открытым страницам. Только страницам — машины не трогаются.
   *  Ответ — имена машин, которым отдано. */
  broadcast(fleet: string, frame: Frame, to: Audience[]): Promise<string[]>;
  /** Открыта ли у человека страница. */
  online(fleet: string, person: string): Promise<boolean>;
  /** Живые из названных номеров пропусков: отозванных в ответе нет. */
  alive(fleet: string, kids: string[]): Promise<string[]>;
  /** Проход соединений /f/<флот> и /m/<флот>/<машина> от служб как есть. */
  fetch(request: Request): Promise<Response>;
  /** Право человека на запрос к машине: считает объект флота — достаёт ли он до неё, — договор запроса и запись машины. Годится — null; нет — слово отказа
   *  и причина: scripts_only — запрос сессии или Host на машину для скриптов; forbidden — до машины он не достаёт либо запрос с пометкой ownerOnly не от владельца и не от админа. */
  gate(fleet: string, person: string, name: string, machine: string): Promise<{ word: "scripts_only" | "forbidden"; why: string } | null>;
  /** Машины флота. */
  machines(fleet: string): Promise<MachineRow[]>;
  /** Чья машина: имя → владелец. И убранные из флота: переписка и точки архива их сессий остаются за владельцем. */
  owners(fleet: string): Promise<Record<string, string>>;
  /** Строки сессий флота: «идёт сейчас» в архиве, сессии на ключе, сводка здоровья. */
  sessions(fleet: string): Promise<SessionRow[]>;
  /** Проекты флота: имя, участники и папка проекта в git, если названа. */
  projects(fleet: string): Promise<Project[]>;
  /** Админы флота: получатели оповещений о сбоях. */
  admins(fleet: string): Promise<string[]>;
}

/** Адреса соединений: /f/<флот> — страница к объекту флота; /m/<флот>/<машина> — Host, Keeper и зрители к объекту машины; ?to=<позывной> — чью ленту слушает зритель.
 *  Тот же адрес без подъёма до WebSocket — отпечаток кода, которым отвечает сам объект (ответ как у /health).
 *  POST /boot — завести флот: тело { fleet, person }, заголовок Authorization: Bearer <секрет BOOT>; ответ — приглашение первого устройства админа. */
export const ROUTES = { fleet: "/f/", machine: "/m/", boot: "/boot", health: "/health" } as const;
