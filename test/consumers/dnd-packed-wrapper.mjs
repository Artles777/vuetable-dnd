import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const root = fileURLToPath(new URL("../..", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "vuetable-dnd-wrapper-"));
const dom = new JSDOM("<!doctype html><html><body></body></html>");
for (const key of ["window", "document", "Element", "HTMLElement", "SVGElement", "Node"]) {
  globalThis[key] = dom.window[key];
}

try {
  const packed = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", directory], { cwd: root, encoding: "utf8" }));
  execFileSync("tar", ["-xzf", join(directory, packed[0].filename), "-C", directory]);
  const packageRoot = join(directory, "package");
  symlinkSync(join(root, "node_modules"), join(packageRoot, "node_modules"), "dir");
  const require = createRequire(join(packageRoot, "package.json"));
  const { createApp, h, nextTick } = require("vue");
  const { Vuetable } = require("vuetable-next/vue3/table");
  const entries = [
    ["CJS generic", () => require("vuetable-dnd")],
    ["CJS explicit", () => require("vuetable-dnd/vue3")],
    ["ESM root", () => import(pathToFileURL(join(packageRoot, "dist/dnd.js")).href)],
    ["ESM explicit", () => import(pathToFileURL(join(packageRoot, "dist/vue3-dnd.js")).href)],
    ["physical generic", () => import(pathToFileURL(join(packageRoot, "dnd.js")).href)],
    ["physical explicit", () => import(pathToFileURL(join(packageRoot, "vue3.js")).href)]
  ];
  for (const [label, load] of entries) {
    const { VuetableDraggable } = await load();
    const table = ["ESM explicit", "physical explicit"].includes(label) ? (await import("vuetable-next/vue3/table")).Vuetable : Vuetable;
    assert.equal(VuetableDraggable.props.fields, table.props.fields, `${label}: inherits fields prop`);
    const fields = ["name"];
    const rows = [{ id: 1, name: "ADDON-01 row" }];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const app = createApp({ render: () => h(VuetableDraggable, { fields, rows, disabled: true }) });
    try {
      const instance = app.mount(container);
      await nextTick();
      assert.equal(container.querySelectorAll("table").length, 1, `${label}: real table rendered`);
      const wrapper = instance.$.subTree.component;
      assert.equal(wrapper.subTree.type, table, `${label}: renders the core component`);
      assert.deepEqual(wrapper.subTree.component.props.fields, fields, `${label}: forwards fields`);
      assert.match(container.textContent, /ADDON-01 row/, `${label}: renders row data`);
    } finally {
      app.unmount();
      container.remove();
    }
    console.log(`PASS ADDON-01 packed wrapper ${label}`);
  }
} finally {
  dom.window.close();
  rmSync(directory, { recursive: true, force: true });
}
