import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { verifyRuntimeIsolation } from "./runtime-isolation.mjs";
import { verifySharedPureModules } from "./shared-pure-modules.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
assert.equal(pkg.name, "vuetable-dnd");
assert.equal(pkg.version, "1.0.2");
assert.equal(pkg.peerDependencies["vuetable-next"], "^1.3.0");
const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], { cwd: root, encoding: "utf8" }));
assert.ok(packed[0].files.some(file => file.path === "CHANGELOG.md"), "Published package is missing CHANGELOG.md");
for (const entry of Object.values(pkg.exports)) {
  for (const filename of typeof entry === "string" ? [entry] : Object.values(entry)) {
    assert.ok(readFileSync(join(root, filename)).length, `Empty export: ${filename}`);
  }
}
verifyRuntimeIsolation(root);
await verifySharedPureModules(root);
const portable = readFileSync(join(root, "dist/dnd.d.ts"), "utf8");
assert.match(portable, /from "vuetable-next"/);
assert.doesNotMatch(portable, /sortablejs|vue-demi|@vue\/composition-api|\.\/public/);

function outputs (directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = join(directory, entry.name);
    return entry.isDirectory() ? outputs(filename) : /\.c?js$/.test(filename) ? [filename] : [];
  });
}
for (const filename of outputs(join(root, "dist"))) {
  const source = readFileSync(filename, "utf8");
  assert.doesNotMatch(source, /sourceMappingURL=|\/Users\/|\/private\/tmp\//, relative(root, filename));
  if (!filename.includes("wrapper.vue")) continue;
  const runtime = filename.includes(".vue2.") ? "vue2" : "vue3";
  assert.ok(source.includes(`vuetable-next/${runtime}/table`), `Wrong table runtime: ${filename}`);
}
for (const runtime of [null, "vue2", "vue3"]) {
  const entry = runtime ? `dist/${runtime}-dnd.js` : "dist/dnd.js";
  const result = await build({
    stdin: { contents: `export { useRowDrag } from "./${entry}";`, resolveDir: root },
    bundle: true, write: false, format: "esm", platform: "browser", metafile: true,
    external: ["vue", "vue-demi", "@vue/composition-api", "sortablejs", "vuetable-next", "vuetable-next/*"],
    outfile: join(root, "unused.js")
  });
  const contributors = Object.values(result.metafile.outputs).flatMap(output => Object.entries(output.inputs)
    .filter(([, input]) => input.bytesInOutput > 0).map(([filename]) => filename));
  assert.ok(!contributors.some(filename => /dnd-column|dnd-wrapper|node_modules\/vuetable-next\//.test(filename)), `Row-only entry includes column or table: ${entry}`);
  for (const format of ["js", "cjs"]) {
    for (const selectedRuntime of runtime ? [runtime] : ["vue2", "vue3"]) {
      const source = readFileSync(join(root, `dist/private/dnd-row.${selectedRuntime}.${format}`), "utf8");
      assert.match(source, format === "js" ? /import\("sortablejs"\)/ : /\.then\(.*require\("sortablejs"\)/s);
      assert.doesNotMatch(source, /from "sortablejs"/);
    }
  }
}
for (const filename of outputs(join(root, "dist"))) {
  try {
    const map = JSON.parse(readFileSync(`${filename}.map`, "utf8"));
    assert.ok(map.sources.every(source => resolve(dirname(filename), source).startsWith(join(root, "src/dnd")) || source.endsWith("src/dnd.ts")), `Embedded non-addon source: ${filename}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
execFileSync(process.execPath, [join(root, "test/consumers/dnd-packed-wrapper.mjs")], { cwd: root, stdio: "inherit" });
console.log("PASS package exports, runtime ownership, pure helpers, row-only tree shaking, lazy Sortable and external core");
