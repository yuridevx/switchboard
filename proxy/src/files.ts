// Файлы посредника с доступом только владельцу: корень секретов и файл двери. На Linux — права 600; на Windows права файла ничего не закрывают,
// там — список доступа из одной записи: пользователь, под которым работает посредник.
import { execFileSync } from "node:child_process";
import { chmodSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { READ_MS } from "@sb/protocol";

const system = (...path: string[]) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...path);
/** Список доступа ставится целиком: наследование снято, одна запись — пользователь процесса. Правка записей по одной (icacls /grant) оставила бы
 *  чужие явные записи: у файла в папке без наследуемых прав они есть с рождения — SYSTEM и администраторы. Путь идёт окружением, не текстом команды. */
const OWNER_ONLY = "$s = New-Object System.Security.AccessControl.FileSecurity; $s.SetAccessRuleProtection($true, $false); $s.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule([System.Security.Principal.WindowsIdentity]::GetCurrent().User, 'FullControl', 'Allow'))); [System.IO.File]::SetAccessControl($env:SB_OWNED_FILE, $s)";

/** Закрыть файл всем, кроме владельца. */
export function ownerOnly(file: string): void {
  if (process.platform !== "win32") return void chmodSync(file, 0o600);
  execFileSync(system("WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", OWNER_ONLY], { stdio: "pipe", timeout: READ_MS, env: { ...process.env, SB_OWNED_FILE: file } });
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
