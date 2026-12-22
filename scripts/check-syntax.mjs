import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const roots = ["server", "shared", "scripts", "electron", "src"];
const extensions = new Set([".js", ".mjs", ".cjs"]);
let failed = false;

function* walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(entryPath);
    else if (extensions.has(path.extname(entry.name))) yield entryPath;
  }
}

for (const root of roots.filter((directory) => fs.existsSync(directory))) {
  for (const file of walk(root)) {
    try {
      execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    } catch (error) {
      failed = true;
      console.error(`${file}\n${error.stderr}`);
    }
  }
}

if (failed) process.exit(1);
console.log("Cú pháp hợp lệ.");
