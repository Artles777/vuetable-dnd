const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { gzipSync } = require("node:zlib");

async function verify () {
  const root = process.argv[2];
  const directory = mkdtempSync(join(tmpdir(), "vuetable-measurement-"));
  const consumer = join(directory, "consumer");
  const destination = join(directory, "measurement");
  const contents = {
    "entry.js": "export const entry = 1;\n",
    "shared.js": "export const shared = 2;\n",
    "lazy.js": "export const lazy = 3;\n",
    "nested.js": "export const nested = 4;\n",
    "orphan.js": "export const orphan = 5;\n"
  };
  try {
    mkdirSync(join(consumer, "node_modules/vue"), { recursive: true });
    writeFileSync(join(consumer, "node_modules/vue/package.json"), JSON.stringify({ version: "3.5.46" }));
    globalThis.bundleFixtureBuild = async options => {
      const outputFiles = Object.entries(contents).map(([name, text]) => ({ path: join(options.outdir, name), contents: Buffer.from(text) }));
      const imported = (name, kind = "import-statement", external = false) => ({ path: external ? name : join(options.outdir, name), kind, external });
      const imports = {
        "entry.js": [imported("shared.js"), imported("lazy.js", "dynamic-import"), imported("external.js", "dynamic-import", true)],
        "shared.js": [],
        "lazy.js": [imported("shared.js"), imported("nested.js", "dynamic-import")],
        "nested.js": [imported("entry.js", "dynamic-import")],
        "orphan.js": [imported("shared.js")]
      };
      return {
        outputFiles,
        metafile: { outputs: Object.fromEntries(outputFiles.map(file => [file.path, {
          ...file.path.endsWith("entry.js") ? { entryPoint: "entry.js" } : {},
          inputs: {}, imports: imports[file.path.slice(options.outdir.length + 1)], bytes: file.contents.length
        }])) }
      };
    };
    const script = join(root, "scripts/measure-bundle.mjs");
    const source = readFileSync(script, "utf8");
    const importStatement = 'import { build } from "esbuild";';
    assert.ok(source.includes(importStatement));
    process.argv = [process.execPath, script, consumer, destination, "--baseline"];
    await import(`data:text/javascript;base64,${Buffer.from(source.replace(importStatement, "const build = globalThis.bundleFixtureBuild;")).toString("base64")}`);
    const report = JSON.parse(readFileSync(join(destination, "sizes.json"), "utf8"));
    const sum = (names, gzip = false) => names.reduce((total, name) => total + (gzip ? gzipSync(contents[name], { level: 9 }).length : Buffer.byteLength(contents[name])), 0);
    const initial = ["entry.js", "shared.js"];
    const reachable = [...initial, "lazy.js", "nested.js"];
    const emitted = [...reachable, "orphan.js"];
    for (const result of report.results) {
      assert.equal(result.initialBytes, sum(initial));
      assert.equal(result.initialGzip, sum(initial, true));
      assert.equal(result.reachableBytes, sum(reachable), "Reachable bytes must include nested dynamic imports once and exclude the orphan");
      assert.equal(result.reachableGzip, sum(reachable, true));
      assert.equal(result.totalBytes, sum(emitted), "Total must retain all emitted outputs including the orphan");
      assert.equal(result.totalGzip, sum(emitted, true));
      assert.equal(result.deferredBytes, sum(emitted) - sum(initial));
      assert.equal(result.deferredGzip, sum(emitted, true) - sum(initial, true));
    }
    assert.ok(report.method.includes("total=all emitted; reachable=entry closure including dynamic"));
    console.log("PASS measurement includes nested dynamic closure and excludes orphan bytes only from reachable totals");
  } finally {
    delete globalThis.bundleFixtureBuild;
    rmSync(directory, { recursive: true, force: true });
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
