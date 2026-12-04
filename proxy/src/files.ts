// Файлы посредника с доступом только владельцу: корень секретов и файл двери. На Linux — права 600; на Windows права файла ничего не закрывают,
// там — список доступа из одной записи: пользователь, под которым работает посредник.
import { execFileSync } from "node:child_process";
import { chmodSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { READ_MS } from "@sb/protocol";

const system = (...path: string[]) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...path);
/** Пользователь процесса, как его знает Windows: SID. У процесса он один на всю жизнь — спрашивается один раз. */
let sid: string | undefined;
const user = () => (sid ??= /S-1-[\d-]+/.exec(execFileSync(system("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", timeout: READ_MS }))![0]);

/** Закрыть файл всем, кроме владельца. На Windows — два шага icacls: /reset снимает явные записи, /inheritance:r с /grant:r снимает
 *  наследуемые и ставит одну — пользователя процесса. Одного второго шага мало: у файла в папке без наследуемых прав чужие явные записи
 *  есть с рождения — SYSTEM и сеанс входа. Список целиком (icacls /restore) не годится: он просит привилегии восстановления, которых
 *  у обычного пользователя нет. PowerShell тоже: его холодный старт на занятом компьютере дольше предела чтения. */
export function ownerOnly(file: string): void {
  if (process.platform !== "win32") return void chmodSync(file, 0o600);
  for (const args of [["/reset"], ["/inheritance:r", "/grant:r", `*${user()}:F`]]) execFileSync(system("icacls.exe"), [file, ...args], { stdio: "pipe", timeout: READ_MS });
}

/** Кому открыт файл на Windows: строки списка доступа. */
export function aclOf(file: string): string[] {
  const out = execFileSync(system("icacls.exe"), [file], { encoding: "utf8", timeout: READ_MS });
  return [...out.matchAll(/(\S[^\r\n]*?):\(/g)].map((m) => m[1]!.replace(file, "").trim());
}

/** Записать файл только для владельца. Сначала закрыт пустой файл, потом в него идёт содержимое; на место он встаёт переименованием:
 *  оборванной записи на месте файла не бывает, и открытым содержимое не лежит ни мгновения. */
export function writeOwned(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, "", { mode: 0o600 });
  ownerOnly(tmp);
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}
