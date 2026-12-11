import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

export const sharedPureModules = [
  { source: "src/dnd/insertionGesture.ts", name: "insertionGesture", entries: ["-dnd"] },
  { source: "src/dnd/columnPreview.ts", name: "columnPreview", entries: ["-dnd"] }
];

export function sharedPureOutput (source, format) {
  const module = sharedPureModules.find(module => module.source === source);
  if (module) return `private/shared/${module.name}.${format === "cjs" ? "cjs" : "js"}`;
}

export function sharedPurePlugin (root) {
  const sources = new Set(sharedPureModules.map(module => resolve(root, module.source)));
  return {
    name: "vuetable-shared-pure-modules",
    apply: "build",
    enforce: "pre",
    async resolveId (source, importer) {
      if (!importer) return;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (resolved && !resolved.external && sources.has(resolved.id)) {
        return { id: resolved.id, external: "relative" };
      }
    }
  };
}

export async function buildSharedPureModules (root) {
  const { build } = await import("esbuild");
  const sources = new Set(sharedPureModules.map(module => resolve(root, module.source)));
  for (const format of ["esm", "cjs"]) {
    const result = await build({
      absWorkingDir: root,
      entryPoints: Object.fromEntries(sharedPureModules.map(module => [module.name, resolve(root, module.source)])),
      outdir: resolve(root, "dist/private/shared"),
      outExtension: { ".js": format === "cjs" ? ".cjs" : ".js" },
      bundle: true,
      packages: "external",
      format,
      target: "es2015",
      minify: true,
      sourcemap: "external",
      metafile: true,
      write: false
    });
    for (const [filename, input] of Object.entries(result.metafile.inputs)) {
      assert.ok(sources.has(resolve(root, filename)) && input.imports.length === 0,
        `Shared helpers must not import runtime or other modules: ${filename}`);
    }
    for (const output of Object.values(result.metafile.outputs)) {
      assert.equal(output.imports.length, 0, `Shared helpers must not import dependencies: ${output.entryPoint}`);
      if (output.entryPoint) {
        assert.deepEqual(Object.keys(output.inputs).map(filename => resolve(root, filename)), [resolve(root, output.entryPoint)],
          `Shared helpers must not import other sources: ${output.entryPoint}`);
      }
    }
    for (const output of result.outputFiles) {
      await mkdir(dirname(output.path), { recursive: true });
      await writeFile(output.path, output.contents);
    }
  }
}

function outputs (directory, found = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) outputs(filename, found);
    else if (/\.c?js$/.test(entry.name)) found.push(filename);
  }
  return found;
}

export async function verifySharedPureModules (root) {
  const { build } = await import("esbuild");
  const posix = filename => relative(root, filename).split(sep).join("/");
  const files = outputs(join(root, "dist")).map(filename => {
    const map = existsSync(`${filename}.map`) ? JSON.parse(readFileSync(`${filename}.map`, "utf8")) : undefined;
    assert.doesNotMatch(readFileSync(filename, "utf8"), /sourceMappingURL=/, `${posix(filename)} must not reference unpublished maps`);
    return {
      filename, path: posix(filename), format: filename.endsWith(".cjs") ? "cjs" : "js", map,
      sources: (map?.sources || []).map(source => posix(resolve(dirname(filename), map.sourceRoot || "", source)))
    };
  });
  const holders = [];
  for (const module of sharedPureModules) {
    for (const format of ["js", "cjs"]) {
      const expected = `dist/${sharedPureOutput(module.source, format)}`;
      const holder = files.find(file => file.path === expected);
      assert.ok(holder, `Missing shared helper output: ${expected}`);
      assert.ok(holder.map, `Missing shared helper source map: ${expected}`);
      const occurrences = files.filter(file => file.format === format)
        .flatMap(file => file.sources.filter(source => source === module.source).map(() => file.path));
      assert.deepEqual(occurrences, [expected], `${module.source} must have exactly one shared holder (${format}): ${occurrences.join(", ") || "none"}`);
      assert.deepEqual(holder.sources, [module.source], `${expected} must contain only its approved source`);
      holders.push(expected);
    }
  }
  const imports = new Map();
  for (const format of ["js", "cjs"]) {
    const result = await build({
      absWorkingDir: root,
      entryPoints: files.filter(file => file.format === format).map(file => file.filename),
      outbase: join(root, "dist"),
      outdir: join(root, ".shared-verify"),
      format: format === "js" ? "esm" : "cjs",
      bundle: false,
      metafile: true,
      write: false,
      logLevel: "silent"
    });
    for (const output of Object.values(result.metafile.outputs)) {
      imports.set(resolve(root, output.entryPoint), output.imports);
    }
  }
  for (const holder of holders) {
    assert.equal(imports.get(resolve(root, holder)).length, 0, `Shared helper output must not import any dependencies: ${holder}`);
  }
  const filesByName = new Map(files.map(file => [file.filename, file]));
  for (const runtime of ["vue2", "vue3"]) {
    for (const format of ["js", "cjs"]) {
      const reachable = new Map();
      for (const entry of ["-dnd"]) {
        const entryPath = `dist/${runtime}${entry}.${format}`;
        const visited = new Set();
        const visit = filename => {
          if (visited.has(filename)) return;
          visited.add(filename);
          const file = filesByName.get(filename);
          assert.ok(file, `Missing graph output: ${posix(filename)} from ${entryPath}`);
          if (holders.includes(file.path)) {
            assert.equal(file.format, format, `${entryPath} crosses shared helper format through ${file.path}`);
          }
          for (const imported of imports.get(filename)) {
            if (imported.path.startsWith(".")) visit(resolve(dirname(filename), imported.path));
          }
        };
        visit(resolve(root, entryPath));
        reachable.set(entry, visited);
      }
      for (const module of sharedPureModules) {
        const holder = `dist/${sharedPureOutput(module.source, format)}`;
        for (const entry of module.entries) {
          assert.ok(reachable.get(entry).has(resolve(root, holder)),
            `${runtime}${entry}.${format} must reach shared helper ${holder}`);
        }
      }
    }
  }
  return holders.sort();
}
