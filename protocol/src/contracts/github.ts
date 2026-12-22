// GitHub (github): приложение флота и его репозитории.
import { Done, Empty, request, z } from "../define.ts";

/** events — приложение подписано на события репозиториев: слияние PR сдаёт шаг-ожидание тикета. Приложение, созданное до событий, заменяют (github.setup с replace). */
export const githubApp = request("github.app", { owner: "github", target: "service", input: Empty, output: z.object({ installed: z.boolean(), name: z.string().optional(), url: z.string().optional(), repos: z.array(z.string()).optional(), events: z.boolean().optional() }) });
export const githubSetup = request("github.setup", { owner: "github", target: "service", admin: true, input: z.object({ code: z.string().optional(), redirect: z.string().optional(), org: z.string().optional(), replace: z.boolean().optional() }), output: z.object({ url: z.string().optional(), installed: z.boolean(), form: z.object({ action: z.string(), manifest: z.unknown() }).optional() }) });
export const githubToken = request("github.token", { owner: "github", target: "service", machineOnly: true, input: z.object({ repo: z.string() }), output: z.object({ token: z.string(), expires: z.number() }) });

/** Репозиторий GitHub: владелец/имя. */
export const Repo = z.string().regex(/^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/, "репозиторий вида владелец/имя");
/** Репозитории флота: к ним машины получают токен, из них берутся папки проектов — определения и память. Не задан — пустой список. Пишет админ со своего устройства. */
export const reposGet = request("repos.get", { owner: "github", target: "service", reads: true, input: Empty, output: z.object({ repos: z.array(Repo) }) });
export const reposSet = request("repos.set", { owner: "github", target: "service", admin: true, deviceOnly: true, input: z.object({ repos: z.array(Repo) }), output: Done });
