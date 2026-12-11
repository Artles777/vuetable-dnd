import { defineConfig, transformWithEsbuild } from "vite";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { sharedPurePlugin, sharedPureOutput } from "./scripts/shared-pure-modules.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const target = process.env.VUETABLE_TARGET === "vue2" ? "vue2" : "vue3";

export default defineConfig({
  plugins: [
    sharedPurePlugin(root),
    {
      name: "dnd-script-only-wrapper",
      enforce: "pre",
      transform (source, id) {
        if (!id.endsWith(".vue")) return;
        const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/);
        if (!script || /<template[\s>]/.test(source)) throw new Error("DnD wrapper must remain script-only");
        return transformWithEsbuild(script[1], id, { loader: "ts", sourcemap: true });
      },
      resolveId (source) {
        if (source === "vuetable-next/vue3/table") return { id: `vuetable-next/${target}/table`, external: true };
      }
    }
  ],
  build: {
    emptyOutDir: target === "vue3",
    target: "es2015",
    lib: {
      entry: {
        [`${target}-dnd`]: resolve(root, "src/dnd.ts"),
        [`private/dnd-row.${target}`]: resolve(root, "src/dnd/useRowDrag.ts"),
        [`private/dnd-column.${target}`]: resolve(root, "src/dnd/useColumnDrag.ts"),
        [`private/dnd-wrapper.${target}`]: resolve(root, "src/dnd/VuetableDraggable.vue")
      },
      fileName: (format, entryName) => `${entryName}.${format === "es" ? "js" : "cjs"}`
    },
    copyPublicDir: false,
    sourcemap: "hidden",
    rollupOptions: {
      external: id => ["vue-demi", "vue", "@vue/composition-api", "sortablejs", "vuetable-next"]
        .some(dependency => id === dependency || id.startsWith(`${dependency}/`)) && id !== "vuetable-next/vue3/table",
      output: ["es", "cjs"].map(format => ({
        format: format as "es" | "cjs",
        exports: "named",
        inlineDynamicImports: false,
        dynamicImportInCjs: false,
        paths: id => sharedPureOutput(relative(root, id).split(sep).join("/"), format) || id,
        chunkFileNames: `chunks/${target}/[name]-[hash].${format === "cjs" ? "cjs" : "js"}`
      }))
    }
  }
});
