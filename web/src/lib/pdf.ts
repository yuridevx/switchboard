// Текст PDF в браузере: строки страниц, как их отдаёт pdf.js. Библиотека грузится только тогда, когда человек выбрал файл.
// Файл со страницы никуда не уходит: службе идёт вынутый текст.
export async function pdfText(file: File): Promise<string> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  // документ освобождает его задача загрузки: у самого документа pdf.js 6 метода нет
  const task = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    let line = "";
    for (const item of (await (await doc.getPage(n)).getTextContent()).items) {
      if (!("str" in item)) continue;
      line += item.str;
      if (item.hasEOL) (lines.push(line), (line = ""));
    }
    if (line) lines.push(line);
  }
  await task.destroy();
  return lines.join("\n");
}
