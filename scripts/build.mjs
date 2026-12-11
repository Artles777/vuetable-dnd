import { spawnSync } from "node:child_process";
import process from "node:process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildSharedPureModules } from "./shared-pure-modules.mjs";

for (const target of ["vue3", "vue2"]) {
  const result = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
    stdio: "inherit",
    env: { ...process.env, VUETABLE_TARGET: target }
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
await buildSharedPureModules(fileURLToPath(new URL("..", import.meta.url)));
await mkdir(new URL("../dist/private/", import.meta.url), { recursive: true });
await copyFile(new URL("../types/dnd.d.ts", import.meta.url), new URL("../dist/dnd.d.ts", import.meta.url));
await writeFile(new URL("../dist/dnd-selector.cjs", import.meta.url),
  'module.exports = Object.assign({}, require("vue-demi").isVue2 ? require("./vue2-dnd.cjs") : require("./vue3-dnd.cjs"));\n');
for (const symbol of ["row", "column", "wrapper"]) {
  await writeFile(new URL(`../dist/private/dnd-${symbol}-selector.cjs`, import.meta.url),
    `module.exports = Object.assign({}, require("vue-demi").isVue2 ? require("./dnd-${symbol}.vue2.cjs") : require("./dnd-${symbol}.vue3.cjs"));\n`);
}
for (const [kind, source] of [
  ["row", 'import selectedRow from "./dnd-row-selector.cjs";\nexport const useRowDrag = selectedRow.useRowDrag;\n'],
  ["column", 'import selectedColumn from "./dnd-column-selector.cjs";\nexport const useColumnDrag = selectedColumn.useColumnDrag;\n'],
  ["wrapper", 'import selectedWrapper from "./dnd-wrapper-selector.cjs";\nexport const VuetableDraggable = selectedWrapper.default;\n']
]) {
  await writeFile(new URL(`../dist/private/dnd-${kind}.js`, import.meta.url), source);
}
await writeFile(new URL("../dist/dnd.js", import.meta.url), [
  'export { useRowDrag } from "./private/dnd-row.js";',
  'export { useColumnDrag } from "./private/dnd-column.js";',
  'export { VuetableDraggable } from "./private/dnd-wrapper.js";',
  ""
].join("\n"));
