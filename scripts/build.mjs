/**
 * Turn src/*.ts into dist/*.js. Node runs the TypeScript directly in a checkout,
 * but refuses to inside node_modules, so an installed copy needs plain JavaScript.
 */
import { chmodSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
rmSync(join(root, "dist"), { recursive: true, force: true });
for (const file of globSync("src/**/*.ts", { cwd: root })) {
  const out = join(root, file.replace(/^src/, "dist").replace(/\.ts$/, ".js"));
  const code = stripTypeScriptTypes(readFileSync(join(root, file), "utf8"))
    .replace(/(\bfrom |\bimport\()"(\.{1,2}\/[^"]+)\.ts"/g, '$1"$2.js"');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, code);
}
chmodSync(join(root, "dist/cli.js"), 0o755);
