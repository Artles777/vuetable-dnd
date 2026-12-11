import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import process from "node:process";

const consumer = process.argv[2] && resolve(process.argv[2]);
const destination = process.argv[3] && resolve(process.argv[3]);
const baseline = process.argv[4] === "--baseline";
assert.ok(consumer && destination, "Pass a fresh packed consumer directory and a temporary output directory");
const vue = JSON.parse(await readFile(join(consumer, "node_modules/vue/package.json"), "utf8"));
const runtime = vue.version.startsWith("2.") ? "vue2" : "vue3";
const results = [];
const hasAddon = await access(join(consumer, "node_modules/vuetable-dnd/package.json")).then(() => true, () => false);
for (const [name, entry, symbol] of [["compatible-root", "vuetable-next"], ["runtime", `vuetable-next/${runtime}`], ...baseline ? [] : [
  ["table-only", `vuetable-next/${runtime}/table`], ...process.env.VUETABLE_ROOT_ONLY === "1" || !hasAddon ? [] : [
    ["dnd-root", "vuetable-dnd"], ["dnd-runtime", `vuetable-dnd/${runtime}`],
    ...["row", "column", "wrapper"].flatMap((kind, index) => [
      [`dnd-root-${kind}`, "vuetable-dnd", ["useRowDrag", "useColumnDrag", "VuetableDraggable"][index]],
      [`dnd-runtime-${kind}`, `vuetable-dnd/${runtime}`, ["useRowDrag", "useColumnDrag", "VuetableDraggable"][index]]
    ])
  ]
]]) {
  const directory = join(destination, name);
  const dnd = name.startsWith("dnd-");
  const result = await build({
    stdin: { contents: `export { ${symbol || (dnd ? "useRowDrag, useColumnDrag, VuetableDraggable" : "default")} } from ${JSON.stringify(entry)};`, resolveDir: consumer, sourcefile: "entry.js" },
    outdir: directory, bundle: true, minify: true, splitting: true, write: false,
    platform: "browser", format: "esm", target: "es2020", metafile: true,
    external: ["vue", "@vue/composition-api"],
    define: { "process.env.NODE_ENV": '"production"' }
  });
  const outputs = new Map(Object.entries(result.metafile.outputs).map(([path, metadata]) => [resolve(path), metadata]));
  const entryOutput = [...outputs].find(([, metadata]) => metadata.entryPoint?.endsWith("entry.js"));
  assert.ok(entryOutput, "Missing entry output");
  const initial = new Set();
  const visit = path => {
    if (initial.has(path)) return;
    initial.add(path);
    for (const imported of outputs.get(path)?.imports || []) {
      if (!imported.external && imported.kind !== "dynamic-import") visit(resolve(imported.path));
    }
  };
  visit(entryOutput[0]);
  const reachable = new Set();
  const visitReachable = path => {
    if (reachable.has(path)) return;
    reachable.add(path);
    for (const imported of outputs.get(path)?.imports || []) {
      if (!imported.external) visitReachable(resolve(imported.path));
    }
  };
  visitReachable(entryOutput[0]);
  let initialBytes = 0;
  let initialGzip = 0;
  let reachableBytes = 0;
  let reachableGzip = 0;
  let totalBytes = 0;
  let totalGzip = 0;
  for (const file of result.outputFiles.filter(file => file.path.endsWith(".js"))) {
    const bytes = file.contents.length;
    const gzip = gzipSync(file.contents, { level: 9 }).length;
    totalBytes += bytes;
    totalGzip += gzip;
    if (initial.has(file.path)) { initialBytes += bytes; initialGzip += gzip; }
    if (reachable.has(file.path)) { reachableBytes += bytes; reachableGzip += gzip; }
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, file.contents);
  }
  const contributors = [...initial].flatMap(path => Object.entries(outputs.get(path)?.inputs || {}).filter(([, value]) => value.bytesInOutput > 0).map(([path]) => path));
  const allContributors = [...outputs.values()].flatMap(metadata => Object.entries(metadata.inputs).filter(([, value]) => value.bytesInOutput > 0).map(([path]) => path));
  if (!dnd) {
    assert.ok(!allContributors.some(path => path.includes("node_modules/sortablejs/")), `${entry} reaches optional Sortable`);
  } else {
    if (name.startsWith("dnd-runtime")) {
      assert.ok(!contributors.some(path => path.includes("node_modules/sortablejs/")), `${entry} eagerly includes Sortable`);
    }
    assert.ok(allContributors.some(path => path.includes("node_modules/sortablejs/")), `${entry} must include the optional Sortable driver`);
  }
  if (!baseline && !dnd) {
    assert.ok(!contributors.some(path => path.includes("node_modules/axios/")), `${entry} eagerly includes Axios`);
  }
  if (!baseline && name !== "compatible-root" && !name.startsWith("dnd-root")) {
    const otherRuntime = runtime === "vue3" ? "vue2" : "vue3";
    assert.ok(!allContributors.some(path => new RegExp(`/dist/(?:${otherRuntime}[.-]|chunks/${otherRuntime}/|private/dnd-[a-z]+\\.${otherRuntime}\\.)`).test(path)), `${entry} includes the other Vue runtime`);
  }
  results.push({ name, entry, initialBytes, initialGzip, deferredBytes: totalBytes - initialBytes, deferredGzip: totalGzip - initialGzip, totalBytes, totalGzip, reachableBytes, reachableGzip });
  await writeFile(join(directory, "metafile.json"), JSON.stringify(result.metafile, null, 2));
}
const report = { vue: vue.version, method: "esbuild browser ESM, es2020, minified, gzip9 per file; Vue external; total=all emitted; reachable=entry closure including dynamic", results };
await mkdir(destination, { recursive: true });
await writeFile(join(destination, "sizes.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
