// Чтение текста PDF настоящим pdf.js: счёт подписки человек отдаёт файлом, странице нужен его текст по строкам.
// чьё: находка совета о выкладке прода 16 дек. — в тестах страницы чтение PDF было подменено, настоящий разбор не исполнял никто.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { pdfText } from "./pdf.ts";

// pdf.js 6 пользуется Uint8Array.toHex: у браузеров он есть (Chrome 140, Safari 18.2, Firefox 133), у Node 24 машины — нет
(Uint8Array.prototype as { toHex?: () => string }).toHex ??= function (this: Uint8Array) {
  return Array.from(this, (b) => b.toString(16).padStart(2, "0")).join("");
};

/** задачи загрузки, которые завёл разбор: по ним видно, освобождена ли каждая */
const tasks = vi.hoisted(() => [] as Array<{ destroyed: boolean }>);
// разбор — настоящий pdf.js: подменён только счёт заведённых задач загрузки
vi.mock("pdfjs-dist", async (original) => {
  const real = await original<typeof import("pdfjs-dist")>();
  return { ...real, getDocument: (src: Parameters<typeof real.getDocument>[0]) => { const task = real.getDocument(src); tasks.push(task); return task; } };
});
// адрес файла воркера страница получает от сборщика (?url): в тесте это файл пакета на диске
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: pathToFileURL(createRequire(import.meta.url).resolve("pdfjs-dist/build/pdf.worker.min.mjs")).href }));

/** PDF счёта из одной страницы: строки текста шрифтом Helvetica, каждая своей строкой страницы. */
function invoice(lines: string[]): File {
  const stream = `BT /F1 12 Tf 40 760 Td ${lines.map((l, i) => `${i ? "0 -18 Td " : ""}(${l}) Tj`).join(" ")} ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => (at.push(pdf.length), (pdf += `${i + 1} 0 obj\n${o}\nendobj\n`)));
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new File([pdf], "invoice.pdf", { type: "application/pdf" });
}

describe("текст PDF", () => {
  it("счёт из PDF: строки страницы — строками текста, по порядку", async () => {
    expect(await pdfText(invoice(["Invoice number 2F4A-0042", "Bill to owner@example.com", "Max plan 20x Dec 2, 2026 - Jan 2, 2027", "Amount due $200.00"])))
      .toBe("Invoice number 2F4A-0042\nBill to owner@example.com\nMax plan 20x Dec 2, 2026 - Jan 2, 2027\nAmount due $200.00");
    expect(tasks.map((t) => t.destroyed)).toEqual([true]);
  });

  it("файл не PDF: разбор отказывает, задача загрузки освобождена", async () => {
    tasks.length = 0;
    await expect(pdfText(new File(["это не PDF"], "note.txt"))).rejects.toThrow();
    expect(tasks.map((t) => t.destroyed)).toEqual([true]);
  });
});
