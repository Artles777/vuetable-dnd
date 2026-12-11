import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import packageJson from "../package.json";

describe("optional DnD package contract", () => {
  it("publishes physical shims for bundlers without package exports support", () => {
    for (const [file, stem] of [["dnd.js", "dnd"], ["vue2.js", "vue2-dnd"], ["vue3.js", "vue3-dnd"]]) {
      expect(packageJson.files).toContain(file);
      expect(packageJson.scripts.lint).toContain(file);
      expect(readFileSync(file, "utf8")).toBe(`export { useRowDrag, useColumnDrag, VuetableDraggable } from "./dist/${stem}.js";\n`);
    }
  });
  it("publishes portable, selectable and deterministic DnD entries", () => {
    expect(packageJson.name).toBe("vuetable-dnd");
    expect(packageJson.version).toBe("1.0.0");
    for (const [entry, stem] of [[".", "dnd"], ["./vue2", "vue2-dnd"], ["./vue3", "vue3-dnd"]]) {
      expect(packageJson.exports[entry as keyof typeof packageJson.exports]).toEqual({
        types: "./dist/dnd.d.ts", import: `./dist/${stem}.js`, require: `./dist/${stem === "dnd" ? "dnd-selector" : stem}.cjs`
      });
      if (entry !== ".") expect(packageJson.typesVersions["*"][entry.slice(2) as "vue2" | "vue3"]).toEqual(["dist/dnd.d.ts"]);
    }
  });
  it("keeps Sortable optional for consumers and pinned for development", () => {
    expect(packageJson.peerDependencies).toHaveProperty("sortablejs", "^1.15.7");
    expect(packageJson.peerDependenciesMeta).toHaveProperty("sortablejs.optional", true);
    expect(packageJson.devDependencies).toHaveProperty("sortablejs", "1.15.7");
    expect(packageJson.dependencies).not.toHaveProperty("sortablejs");
    expect(packageJson).not.toHaveProperty("optionalDependencies.sortablejs");
  });
  it("uses core only through its published peer contract", () => {
    expect(packageJson.peerDependencies).toHaveProperty("vuetable-next", "^1.3.0");
    expect(Object.keys(packageJson.dependencies)).toEqual(["vue-demi"]);
    expect(readFileSync("src/dnd/VuetableDraggable.vue", "utf8")).toContain('from "vuetable-next/vue3/table"');
    expect(readFileSync("vite.config.ts", "utf8")).toContain("id.startsWith");
  });
  it("includes the approved column composable in the selectable DnD facade", () => {
    expect(readFileSync("scripts/build.mjs", "utf8")).toContain("export const useColumnDrag = selectedColumn.useColumnDrag;");
  });
  it("generates one private ESM facade per selector and only reexports from the root", () => {
    const source = readFileSync("scripts/build.mjs", "utf8");
    for (const [kind, symbol] of [["row", "useRowDrag"], ["column", "useColumnDrag"], ["wrapper", "VuetableDraggable"]]) {
      expect(source).toContain(`export { ${symbol} } from "./private/dnd-${kind}.js";`);
      expect(source).toContain(`./dnd-${kind}-selector.cjs`);
    }
    expect(source).not.toContain('import selectedRow from "./private/dnd-row-selector.cjs";');
  });
  it("keeps portable types free of optional engine and composition dependencies", () => {
    const source = readFileSync("types/dnd.d.ts", "utf8");
    expect(source).toContain('from "vuetable-next"');
    expect(source).not.toMatch(/sortablejs|vue-demi|@vue\/composition-api|\.\/public/);
    for (const extension of ["ts", "cts"]) {
      const fixture = readFileSync(`test/types/entries.${extension}`, "utf8");
      for (const entry of ["vuetable-dnd", "vuetable-dnd/vue2", "vuetable-dnd/vue3"]) expect(fixture).toContain(entry);
    }
  });
  it("checks external table runtimes, row-only imports and lazy Sortable in emitted artifacts", () => {
    const output = execFileSync(process.execPath, ["scripts/verify-package.mjs"], { encoding: "utf8", timeout: 30000 });
    expect(output).toContain("PASS package exports, runtime ownership, pure helpers, row-only tree shaking, lazy Sortable and external core");
  });
  it("measures optional named DnD entries separately from ordinary bundles", () => {
    const source = readFileSync("scripts/measure-bundle.mjs", "utf8");
    expect(source).toContain('"dnd-root"');
    expect(source).toContain('"dnd-runtime"');
    expect(source).toContain("useRowDrag, useColumnDrag, VuetableDraggable");
  });
  it("counts orphan output in emitted totals but not the reachable dynamic closure", () => {
    const output = execFileSync(process.execPath, ["test/consumers/dnd-measurement.cjs", resolve(".")], { encoding: "utf8", timeout: 30000 });
    expect(output).toContain("PASS measurement includes nested dynamic closure");
  });
});
