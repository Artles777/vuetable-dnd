import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export const runtimeOwnedSources = [
  "src/dnd/driverLifecycle.ts", "src/dnd/useRowDrag.ts", "src/dnd/useColumnDrag.ts",
  "src/dnd/VuetableDraggable.vue", "src/dnd/handleIcon.ts"
];
const runtimes = ["vue2", "vue3"];
const formats = ["js", "cjs"];
const kinds = ["row", "column", "wrapper"];

export function privateDndOutput (kind, runtime, format) {
  return `private/dnd-${kind}.${runtime}.${format}`;
}

function outputs (directory, found = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) outputs(path, found);
    else if (/\.c?js$/.test(entry.name)) found.push(path);
  }
  return found;
}

function runtimeOf (path) {
  return runtimes.find(runtime => new RegExp(`^dist/(?:chunks/${runtime}/|private/dnd-[a-z]+\\.${runtime}\\.|${runtime}[.-])`).test(path));
}

export function verifyRuntimeIsolation (root) {
  const posix = filename => relative(root, filename).split(sep).join("/");
  const files = outputs(join(root, "dist")).map(filename => {
    const map = existsSync(`${filename}.map`) ? JSON.parse(readFileSync(`${filename}.map`, "utf8")) : { sources: [] };
    return {
      filename,
      path: posix(filename),
      runtime: runtimeOf(posix(filename)),
      format: filename.endsWith(".cjs") ? "cjs" : "js",
      sources: map.sources.map(source => posix(resolve(dirname(filename), map.sourceRoot || "", source))),
      imports: [...readFileSync(filename, "utf8").matchAll(/(?:from\s*|import\s*(?:\(\s*)?|require\s*\()\s*["'](\.[^"']+)["']/g)].map(([, specifier]) => specifier)
    };
  });
  const controllers = [];
  for (const kind of kinds) {
    for (const runtime of runtimes) {
      for (const format of formats) {
        const expected = `dist/${privateDndOutput(kind, runtime, format)}`;
        assert.ok(files.some(file => file.path === expected), `Missing private DnD output: ${expected}`);
        const stale = `dist/private/${runtime}-dnd-${kind}.${format}`;
        assert.ok(!files.some(file => file.path === stale), `Stale private DnD output: ${stale}`);
        controllers.push(expected);
      }
    }
  }
  for (const source of runtimeOwnedSources) {
    for (const format of formats) {
      const holders = files.filter(file => file.format === format && file.sources.includes(source));
      assert.deepEqual(holders.map(file => file.runtime).sort(), runtimes,
        `${source} must have one private copy per runtime (${format}): ${holders.map(file => file.path).join(", ") || "none"}`);
    }
  }
  const filesByName = new Map(files.map(file => [file.filename, file]));
  for (const file of files.filter(file => file.runtime)) {
    const pending = [file];
    const visited = new Set([file.filename]);
    while (pending.length) {
      const current = pending.pop();
      for (const specifier of current.imports) {
        const filename = resolve(dirname(current.filename), specifier);
        const target = runtimeOf(posix(filename));
        assert.ok(!target || target === file.runtime, `${file.path} crosses into the ${target} runtime through ${current.path}: ${specifier}`);
        if (filesByName.has(filename) && !visited.has(filename)) {
          visited.add(filename);
          pending.push(filesByName.get(filename));
        }
      }
    }
  }
  return controllers.sort();
}
