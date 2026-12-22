// The files `lapdog-ci init` writes in the user's repository.
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
export async function writeText(path, text) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
}
export async function writeExecutable(path, text) {
    await writeText(path, text);
    await chmod(path, 0o755);
}
// The build copies it: pnpm asks to approve a package with a skills/ folder, then gitignores what init wrote.
/** The skill shipped inside this package. */
export function packagedSkill() {
    return readFile(join(import.meta.dirname, "../lapdog-skill.md"), "utf8");
}
