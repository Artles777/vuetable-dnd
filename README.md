# vuetable-dnd

Optional row and column drag-and-drop for `vuetable-next`, supporting Vue 2.6,
Vue 2.7 and Vue 3. This package contains the controllers and wrapper, not a second
table implementation. Install the core package separately.

## Install

> Release status (2026-12-11): `vuetable-dnd` 1.0.0 is not yet published.
> It requires `vuetable-next` 1.3.0 or a compatible later version, but 1.3.0
> is not yet available on npm (only 1.2.0 is published). The installation
> command below is for use after both releases are available.

```sh
npm install vuetable-next@^1.3.0 vuetable-dnd sortablejs@^1.15.7
```

`vue-demi` is a dependency. Vue and `vuetable-next` are required peers.
`sortablejs` is an optional peer: imports work without it, but a drag controller
needs it when it starts. The engine is loaded lazily, never eagerly imported.
For Vue 2.6 also install `@vue/composition-api@^1.7.2` and register it with Vue
before mounting the application. Vue 2.7 and Vue 3 do not need that plugin.

## Runtime entries

```ts
import { useRowDrag, useColumnDrag, VuetableDraggable } from "vuetable-dnd";
```

The root automatically selects the installed Vue runtime. Prefer the explicit
`vuetable-dnd/vue2` or `vuetable-dnd/vue3` entry when your bundler knows
the target. Each entry supports ESM, CommonJS and portable TypeScript types.
Physical `vue2.js`, `vue3.js` and `dnd.js` shims support legacy bundlers such as
webpack 4. Importing only `useRowDrag` does not pull in the column controller or
table wrapper. Core and every core subpath remain external to the addon build.

## Wrapper (Vue 3)

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VuetableDraggable } from "vuetable-dnd/vue3";
import "vuetable-next/style.css";

const rows = ref([{ id: 1, name: "One" }, { id: 2, name: "Two" }]);
const fields = ["__handle", "name"];
</script>

<template>
  <VuetableDraggable v-model:rows="rows" :fields="fields" :api-mode="false" />
</template>
```

The wrapper forwards core table props, attributes and slots and inherits its
defaults. It emits `update:rows` and `reorder`. Set `column-drag` to enable column
dragging, with `update:columnOrder` and `column-reorder` events. On Vue 2 use the
`/vue2` entry and `:rows="rows" @update:rows="rows = $event"` instead of Vue 3
argument `v-model` syntax. Use the same runtime for the table and addon.

## Existing table (Vue 3)

```ts
import { ref } from "vue";
import Vuetable from "vuetable-next/vue3/table";
import { useRowDrag, useColumnDrag } from "vuetable-dnd/vue3";

const table = ref(null);
const rows = ref([{ id: 1, name: "One" }, { id: 2, name: "Two" }]);
const columnOrder = ref<string[]>([]);
const rowDrag = useRowDrag(table, {
  onReorder: event => { rows.value = event.rows; }
});
const columnDrag = useColumnDrag(table, {
  onReorder: event => { columnOrder.value = event.order; }
});
```

Bind `table` as the table ref, `rows` as `data` with `api-mode` disabled, and
`columnOrder` as `column-order` when controlling column order. Include a core
`__handle` field for row dragging. Controllers propose reordered data; update
your state in the callback. Both return `ready`, `error`, `cancel()`, `refresh()`
and `move(oldIndex, newIndex)`. Remove either controller when not needed.

Rows need unique stable IDs (`trackBy`, `id` by default). Loading, disabled,
grouped or merged-span states can block dragging; `canDrag` and `columnCanDrag`
restrict eligibility. Sorted rows are blocked by default. Opt into
`sortedRowDrag: "manual-on-drop"` (wrapper: `sorted-row-drag="manual-on-drop"`)
only when the app can accept the new row order and clear sorting on drop.
For controlled sorting, handle the core `update:sortOrder` event as well as
the row reorder event. Header handles use the core table CSS configuration,
including `handleIcon`, `columnDragIcon` and `columnDragPosition`.

## Build and test

See [CONTRIBUTING.md](CONTRIBUTING.md) for installing a packed core baseline,
building, running the migrated suites and checking types and package contents.
No source aliases to a sibling core checkout are used in tests.

## License

MIT; see [LICENSE](LICENSE).
