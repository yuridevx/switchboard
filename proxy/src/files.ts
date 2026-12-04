// Файлы посредника с доступом только владельцу: корень секретов и файл двери. На Linux — права 600; на Windows права файла ничего не закрывают,
// там — список доступа: наследование снято, право есть только у пользователя, под которым работает посредник.
import { execFileSync } from "node:child_process";
import { chmodSync, renameSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { READ_MS } from "@sb/protocol";

const icacls = () => join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
/** Пользователь процесса, как его называет Windows: с доменом или именем компьютера. */
export const owner = () => (process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${userInfo().username}` : userInfo().username);

/** Закрыть файл всем, кроме владельца. */
export function ownerOnly(file: string): void {
  if (process.platform !== "win32") return void chmodSync(file, 0o600);
  execFileSync(icacls(), [file, "/inheritance:r", "/grant:r", `${owner()}:F`], { stdio: "pipe", timeout: READ_MS });
}

/** Кому открыт файл на Windows: строки списка доступа. */
export function aclOf(file: string): string[] {
  const out = execFileSync(icacls(), [file], { encoding: "utf8", timeout: READ_MS });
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
