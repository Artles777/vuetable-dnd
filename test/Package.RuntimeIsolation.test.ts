import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { privateDndOutput, runtimeOwnedSources, verifyRuntimeIsolation } from "../scripts/runtime-isolation.mjs";

type Layout = Record<string, { code: string; sources?: string[] }>;

function layout (): Layout {
  const files: Layout = {};
  for (const [extension, load] of [["js", (path: string) => `import ${JSON.stringify(path)};`], ["cjs", (path: string) => `require(${JSON.stringify(path)});`]] as const) {
    for (const runtime of ["vue2", "vue3"]) {
      files[`dist/chunks/${runtime}/handleContent-hash.${extension}`] = {
        code: "const sources = new WeakMap();",
        sources: ["src/dnd/driverLifecycle.ts", "src/dnd/insertionGesture.ts", "src/dnd/handleContent.ts"]
      };
      files[`dist/chunks/${runtime}/VuetableHandleIcon-hash.${extension}`] = { code: "", sources: ["src/dnd/handleIcon.ts"] };
      files[`dist/private/dnd-row.${runtime}.${extension}`] = {
        code: load(`../chunks/${runtime}/handleContent-hash.${extension}`), sources: ["src/dnd/useRowDrag.ts"]
      };
      files[`dist/private/dnd-column.${runtime}.${extension}`] = {
        code: [`../chunks/${runtime}/handleContent-hash.${extension}`, `../chunks/${runtime}/VuetableHandleIcon-hash.${extension}`].map(load).join("\n"),
        sources: ["src/dnd/useColumnDrag.ts", "src/dnd/columnPreview.ts"]
      };
      files[`dist/private/dnd-wrapper.${runtime}.${extension}`] = {
        code: [`./dnd-row.${runtime}.${extension}`, `./dnd-column.${runtime}.${extension}`].map(load).join("\n"),
        sources: ["src/dnd/VuetableDraggable.vue"]
      };
      files[`dist/${runtime}-dnd.${extension}`] = {
        code: ["row", "column", "wrapper"].map(kind => load(`./private/dnd-${kind}.${runtime}.${extension}`)).join("\n"), sources: ["src/dnd.ts"]
      };
    }
  }
  files["dist/private/dnd-row-selector.cjs"] = { code: 'module.exports = require("./dnd-row.vue2.cjs") || require("./dnd-row.vue3.cjs");' };
  files["dist/private/dnd-row.js"] = { code: 'import selected from "./dnd-row-selector.cjs";' };
  return files;
}

function verify (files: Layout) {
  const root = mkdtempSync(join(tmpdir(), "vuetable-runtime-"));
  try {
    for (const [path, { code, sources }] of Object.entries(files)) {
      const filename = join(root, path);
      mkdirSync(dirname(filename), { recursive: true });
      writeFileSync(filename, code);
      if (sources) {
        const depth = path.split("/").length - 1;
        writeFileSync(`${filename}.map`, JSON.stringify({ version: 3, sources: sources.map(source => `${"../".repeat(depth)}${source}`), mappings: "" }));
      }
    }
    return verifyRuntimeIsolation(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("per-runtime DnD ownership contract", () => {
  it("names private controllers so both runtime copies of one file pack next to each other", () => {
    expect(privateDndOutput("row", "vue2", "js")).toBe("private/dnd-row.vue2.js");
    expect(privateDndOutput("column", "vue3", "cjs")).toBe("private/dnd-column.vue3.cjs");
    expect(runtimeOwnedSources).toEqual([
      "src/dnd/driverLifecycle.ts", "src/dnd/useRowDrag.ts", "src/dnd/useColumnDrag.ts",
      "src/dnd/VuetableDraggable.vue", "src/dnd/handleIcon.ts"
    ]);
  });

  it("accepts one private copy of every stateful module per runtime and format", () => {
    expect(verify(layout())).toEqual([
      "dist/private/dnd-column.vue2.cjs", "dist/private/dnd-column.vue2.js", "dist/private/dnd-column.vue3.cjs", "dist/private/dnd-column.vue3.js",
      "dist/private/dnd-row.vue2.cjs", "dist/private/dnd-row.vue2.js", "dist/private/dnd-row.vue3.cjs", "dist/private/dnd-row.vue3.js",
      "dist/private/dnd-wrapper.vue2.cjs", "dist/private/dnd-wrapper.vue2.js", "dist/private/dnd-wrapper.vue3.cjs", "dist/private/dnd-wrapper.vue3.js"
    ]);
  });

  it("rejects ownership state merged across runtimes", () => {
    const merged = layout();
    delete merged["dist/chunks/vue3/handleContent-hash.js"];
    for (const kind of ["row", "column"]) {
      merged[`dist/private/dnd-${kind}.vue3.js`].code = merged[`dist/private/dnd-${kind}.vue2.js`].code;
    }
    expect(() => verify(merged)).toThrow(/driverLifecycle\.ts must have one private copy per runtime/);
    const crossed = layout();
    crossed["dist/private/dnd-row.vue3.cjs"].code += '\nrequire("./dnd-row.vue2.cjs");';
    expect(() => verify(crossed)).toThrow(/dnd-row\.vue3\.cjs crosses into the vue2 runtime/);
    const chunk = layout();
    chunk["dist/private/dnd-column.vue2.js"].code += '\nimport "../chunks/vue3/VuetableHandleIcon-hash.js";';
    expect(() => verify(chunk)).toThrow(/dnd-column\.vue2\.js crosses into the vue3 runtime/);
  });

  it("rejects stateful modules hoisted into runtime-neutral or duplicated outputs", () => {
    for (const source of runtimeOwnedSources) {
      const neutral = layout();
      neutral["dist/chunks/shared/state.js"] = { code: "", sources: [source] };
      expect(() => verify(neutral), source).toThrow(/must have one private copy per runtime/);
    }
    const duplicated = layout();
    duplicated["dist/private/dnd-column.vue2.js"].sources!.push("src/dnd/useRowDrag.ts");
    expect(() => verify(duplicated)).toThrow(/useRowDrag\.ts must have one private copy per runtime/);
  });

  it.each(["js", "cjs"])("rejects cross-runtime imports through a neutral bridge (%s)", extension => {
    for (const root of [`dist/private/dnd-row.vue3.${extension}`, `dist/chunks/vue3/unreferenced.${extension}`]) {
      const bridged = layout();
      const load = (path: string) => extension === "js" ? `import ${JSON.stringify(path)};` : `require(${JSON.stringify(path)});`;
      bridged[root] = { ...bridged[root], code: load(`${root.includes("/chunks/") ? "../../" : "../"}runtime-bridge.${extension}`) };
      bridged[`dist/runtime-bridge.${extension}`] = { code: load(`./chunks/vue2/handleContent-hash.${extension}`) };
      expect(() => verify(bridged), root).toThrow(/crosses into the vue2 runtime/);
    }
  });

  it.each(["js", "cjs"])("accepts same-runtime and neutral cycles without checking selectors as roots (%s)", extension => {
    const cyclic = layout();
    const load = (path: string) => extension === "js" ? `import ${JSON.stringify(path)};` : `require(${JSON.stringify(path)});`;
    cyclic[`dist/private/dnd-row.vue3.${extension}`].code += `\n${load(`../runtime-bridge.${extension}`)}`;
    cyclic[`dist/runtime-bridge.${extension}`] = {
      code: ["runtime-cycle", "private/dnd-row.vue3", "chunks/vue3/handleContent-hash"].map(path => load(`./${path}.${extension}`)).join("\n")
    };
    cyclic[`dist/runtime-cycle.${extension}`] = { code: load(`./runtime-bridge.${extension}`) };
    expect(verify(cyclic)).toHaveLength(12);
  });

  it("rejects missing controllers and stale names from an earlier layout", () => {
    const missing = layout();
    delete missing["dist/private/dnd-wrapper.vue3.cjs"];
    expect(() => verify(missing)).toThrow(/Missing private DnD output: dist\/private\/dnd-wrapper\.vue3\.cjs/);
    const stale = layout();
    stale["dist/private/vue2-dnd-row.js"] = { code: "" };
    expect(() => verify(stale)).toThrow(/Stale private DnD output: dist\/private\/vue2-dnd-row\.js/);
  });
});
