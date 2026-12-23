// Куда ложится собранное. Коробка называет свою папку (SB2_OUT): общая на рабочую копию — это вторая коробка, стирающая страницу и сборку под
// первой, а по виду — ошибка продукта (23 дек. 2026).
import path from "node:path";

/** Собранная страница; без своей папки — та, что отдаёт выкладке services/wrangler.jsonc. */
export const pageDir = (root) => (process.env.SB2_OUT ? path.join(process.env.SB2_OUT, "page") : path.join(root, "web/dist"));
/** Собранные части машины этой сборки. */
export const buildDir = (root, build) => path.join(process.env.SB2_OUT ?? path.join(root, "dist"), "builds", String(build));
