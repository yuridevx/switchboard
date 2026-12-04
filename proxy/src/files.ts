// Файлы посредника с доступом только владельцу: корень секретов и файл двери. На Linux — права 600; на Windows права файла ничего не закрывают,
// там — список доступа из одной записи: пользователь, под которым работает посредник.
import { execFileSync } from "node:child_process";
import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { READ_MS } from "@sb/protocol";

const system = (...path: string[]) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...path);
/** Пользователь процесса, как его знает Windows: SID. У процесса он один на всю жизнь — спрашивается один раз. */
let sid: string | undefined;
const user = () => (sid ??= /S-1-[\d-]+/.exec(execFileSync(system("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", timeout: READ_MS }))![0]);

/** Закрыть файл всем, кроме владельца. На Windows список доступа ставится целиком (icacls /restore): наследование снято, одна запись —
 *  пользователь процесса. Правка записей по одной (icacls /grant) оставила бы чужие явные записи: у файла в папке без наследуемых прав они есть
 *  с рождения — SYSTEM и администраторы. Список идёт файлом рядом: так его принимает icacls. PowerShell тут не годится: его холодный старт
 *  на занятом компьютере дольше предела чтения. */
export function ownerOnly(file: string): void {
  if (process.platform !== "win32") return void chmodSync(file, 0o600);
  const acl = `${file}.acl`;
  writeFileSync(acl, `${basename(file)}\r\nD:P(A;;FA;;;${user()})\r\n`, "utf16le");
  execFileSync(system("icacls.exe"), [dirname(file), "/restore", acl], { stdio: "pipe", timeout: READ_MS });
  rmSync(acl);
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
