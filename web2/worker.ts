// Worker второй страницы: запросы (/call), сокеты (/f/*, /m/*) и здоровье служб (/health) уходят к службам флота как есть.
// Файлы страницы сюда не доходят — их отдаёт Cloudflare (wrangler.jsonc). Остальное — 404, не главная страница: иначе страница
// прежней версии, спросив свой скрипт у новой, получит HTML вместо скрипта и молча останется пустой.
export type Env = { SERVICES: { fetch(req: Request): Promise<Response> } };

const TO_SERVICES = /^\/(call$|health$|f\/|m\/)/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return TO_SERVICES.test(new URL(req.url).pathname) ? env.SERVICES.fetch(req) : new Response("not found\n", { status: 404 });
  },
};
