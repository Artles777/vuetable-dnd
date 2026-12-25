# vuetable-dnd

**Let users drag rows and columns in a [`vuetable-next`](https://www.npmjs.com/package/vuetable-next) table.**
For Vue 2.6, Vue 2.7 and Vue 3.

**[npm](https://www.npmjs.com/package/vuetable-dnd)** ·
**[GitHub](https://github.com/Artles777/vuetable-dnd)** ·
**[Changelog](https://github.com/Artles777/vuetable-dnd/blob/main/CHANGELOG.md)** ·
**[Live demo](https://artles777.github.io/vuetable-next/demos/drag-and-drop)** ·
**[Full guide](https://github.com/Artles777/vuetable-next/blob/main/docs/drag-and-drop.md)** ·
**[Core table](https://github.com/Artles777/vuetable-next)**

This is an optional addon, not a standalone table. `vuetable-next` renders the
table, and this package adds drag handles, keyboard shortcuts and reorder events.

**Jump to:** [Install](#install) · [Quick start](#quick-start) ·
[Existing table](#existing-table-vue-3) · [How changes are applied](#how-changes-are-applied) ·
[Column filters](#tables-with-column-filters) · [Limitations](#limitations) ·
[API](#api-at-a-glance) · [Compatibility](#compatibility)

## Do I need this package?

| You want… | Install |
| --- | --- |
| A table with sorting, selection, pagination or pinned columns | `vuetable-next` only |
| To save or set the column order without dragging | `vuetable-next` only, with its `columnOrder` prop |
| **Users to drag rows, columns or both** | `vuetable-next` + `vuetable-dnd` + `sortablejs` |

The core `__handle` field only shows an icon. This addon makes it draggable.

**What you get**

- Row and column dragging by mouse or touch, plus keyboard shortcuts:
  <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> for rows and <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> for columns.
- A marker that shows where the item will land. The table keeps its layout until the drop.
- Selection and open detail rows that stay with their records.
- Control over the result. Your app accepts or ignores row moves, and column moves too
  if you bind `columnOrder`. Your arrays are never mutated.

## Install

Already using `vuetable-next` 1.3.0 or newer:

```sh
npm install vuetable-dnd sortablejs
```

Starting from scratch:

```sh
npm install vuetable-next vuetable-dnd sortablejs
```

| Package | Range | Needed for |
| --- | --- | --- |
| `vuetable-next` | `^1.3.0` | Always. It is the table. |
| `vue` | `^2.6.14 \|\| ^3.5.3` | Always |
| `sortablejs` | `^1.15.7` | Mouse and touch dragging |
| `@vue/composition-api` | `^1.7.2` | Vue 2.6 only |

### Why is SortableJS an "optional" peer?

You can **import** this package without SortableJS, because the drag engine is loaded
only when an enabled controller starts. You cannot **drag** with a mouse or touch
without it. npm does not add optional peers for you, so install it yourself.

If it is missing, `ready` stays `false` and `error` tells you to install
`sortablejs`. Keyboard shortcuts and `move()` do not depend on it.

### Vue 2.6 setup

Install the Composition API plugin and register it before mounting the app, even
if your components use the Options API:

```sh
npm install "@vue/composition-api@^1.7.2"
```

```js
import Vue from "vue";
import VueCompositionAPI from "@vue/composition-api";

Vue.use(VueCompositionAPI);
```

Vue 2.7 and Vue 3 do not need this plugin.

## Quick start

`VuetableDraggable` is a `vuetable-next` table with dragging built in. It accepts
the core table's props and slots. `__handle` adds the row handles and `column-drag`
turns on column dragging.

### Wrapper (Vue 3)

```vue
<script setup lang="ts">
import { ref } from "vue";
import { VuetableDraggable } from "vuetable-dnd";
import "vuetable-next/style.css";

const fields = ["__handle", "name", "revenue"];
const rows = ref([
  { id: 1, name: "Campaign A", revenue: 125 },
  { id: 2, name: "Campaign B", revenue: 250 }
]);
</script>

<template>
  <VuetableDraggable v-model:rows="rows" :fields="fields" column-drag />
</template>
```

### Wrapper (Vue 2.6 and Vue 2.7)

```vue
<template>
  <VuetableDraggable :rows.sync="rows" :fields="fields" column-drag />
</template>

<script>
import { VuetableDraggable } from "vuetable-dnd";
import "vuetable-next/style.css";

export default {
  components: { VuetableDraggable },
  data () {
    return {
      fields: ["__handle", "name", "revenue"],
      rows: [
        { id: 1, name: "Campaign A", revenue: 125 },
        { id: 2, name: "Campaign B", revenue: 250 }
      ]
    };
  }
};
</script>
```

The default class names target Semantic UI. The core package also supports
[your own CSS or Tailwind](https://github.com/Artles777/vuetable-next/blob/main/docs/theming.md).

## Existing table (Vue 3)

Keep your `Vuetable` and attach only the controllers you need:

```vue
<script setup lang="ts">
import { ref } from "vue";
import Vuetable from "vuetable-next";
import { useRowDrag, useColumnDrag } from "vuetable-dnd";
import "vuetable-next/style.css";

interface Campaign {
  id: number;
  name: string;
  revenue: number;
}

const table = ref(null);
const fields = ["__handle", "name", "revenue"];
const rows = ref<Campaign[]>([
  { id: 1, name: "Campaign A", revenue: 125 },
  { id: 2, name: "Campaign B", revenue: 250 }
]);

const rowDrag = useRowDrag<Campaign>(table, {
  onReorder: event => { rows.value = event.rows; }
});
const columnDrag = useColumnDrag(table);
</script>

<template>
  <Vuetable ref="table" :fields="fields" :data="rows" :api-mode="false" />
  <p v-if="rowDrag.error.value || columnDrag.error.value">Dragging is unavailable.</p>
</template>
```

In Vue 2, call the same functions in `setup()` and give
the template one root element. Import `ref` from `vue` on Vue 2.7, or from
`@vue/composition-api` on Vue 2.6.

## How changes are applied

A row drop is a **proposal**: the addon sends you the new order, and the table changes
when your state does. Column drops work the same way when you bind `columnOrder`.
Without that binding, the table applies the new column order itself.

| What moved | You receive | To accept it | If you ignore it |
| --- | --- | --- | --- |
| Rows | `update:rows` and `reorder`, or `onReorder` | Replace your array with the new rows | Rows keep their old order |
| Columns, with no `columnOrder` bound | `update:columnOrder` and `column-reorder` | Nothing, the table keeps the order itself | The new order still applies until the table unmounts |
| Columns, with `columnOrder` bound (even to `[]`) | The same events, or `onReorder` | Update your `columnOrder` array | Columns keep their old order |
| Sorted rows, opt-in | `reorder` only, or `onReorder` | Accept the rows **and** the cleared sorting together | Rows and sorting stay as they were |

`v-model:rows` and `:rows.sync` accept ordinary row moves for you. `columnOrder` is
a list of field names, not field definitions.

**Saving:** the addon never writes to your server. Send the row IDs or column names
to your own endpoint, and set `loading` to pause dragging while you save.

### Dragging sorted rows

Row dragging is blocked while the table is sorted. To allow it, opt in and accept
both values in one handler:

```vue
<VuetableDraggable
  :rows="displayedRows"
  :sort-order="sortOrder"
  :fields="fields"
  sorted-row-drag="manual-on-drop"
  @reorder="acceptOrder"
/>
```

```ts
import type { RowDragReorderEvent } from "vuetable-dnd";

function acceptOrder(event: RowDragReorderEvent<Campaign>) {
  manualRows.value = event.rows;
  if (event.nextSortOrder) sortOrder.value = event.nextSortOrder;
}
```

Here `manualRows` and `sortOrder` are your own refs, `displayedRows` is your sorted view
of `manualRows`, and `Campaign` is your row type. A `v-model:rows` or `.sync` binding is
not enough in this mode. See the
[sorted rows guide](https://github.com/Artles777/vuetable-next/blob/main/docs/drag-and-drop.md#sorted-rows-accept-manual-order-on-drop).

### Tables with column filters

`vuetable-next` 1.6.0 adds optional column filters, which can show a row of your own
filter controls below the column headers.

- **Columns:** use `vuetable-dnd` 1.0.2 or newer with that row. Version 1.0.1 turns
  column dragging off when the row appears. Users still drag a column by its header,
  and its filter cell moves with it.
- **Rows:** dragging is unavailable while a filter hides some rows, because their
  position in the new order would be unclear. Clear the filters to reorder rows.

Filters without that row, such as controls outside the table, do not affect column
dragging. You do not need `vuetable-next` 1.6.0 to use this version of the addon.
See [filters and drag-and-drop](https://github.com/Artles777/vuetable-next/blob/main/docs/filtering.md#drag-and-drop).

## Limitations

**Rows**

- Row dragging works with local data only, not API mode or a `data-manager`.
  `VuetableDraggable` always uses local data.
- Every row needs a unique, stable ID (`id`, or the field set in `track-by`).
- The displayed rows must match the array you pass, in the same order. Core's
  `local-sort` shows a sorted copy, so it can block row dragging even with
  `manual-on-drop`. In that mode, sort the array yourself.

**Columns**

- Columns move only within their own contiguous header group.
- Fixed columns cannot be moved or crossed. Handle and checkbox columns stay in place.
- Custom header rows block column dragging, and so do the `tableHeader`, `beforeHeader`,
  `afterHeader` and `tableHeaderGroups` slots. The table's own filter row is supported.
- For a table that loads rows from an API, use `useColumnDrag` on the core table.

**Both**

- Merged body cells pause row and column dragging.
- Moving several rows at once, moving a whole column group and dragging between
  tables are not supported.

## API at a glance

| Export | Use it for |
| --- | --- |
| `VuetableDraggable` | A complete table with dragging |
| `useRowDrag(table, options)` | Row dragging on an existing table. `onReorder` is required. |
| `useColumnDrag(table, options?)` | Column dragging on an existing table. `onReorder` is required only when `columnOrder` is bound. |

| Option | Composables | `VuetableDraggable` |
| --- | --- | --- |
| Turn dragging off | `disabled` | `disabled` |
| Pause while saving | `loading` | `loading` |
| Choose which rows can be picked up | `canDrag` in `useRowDrag` | `can-drag` |
| Choose which columns can be picked up | `canDrag` in `useColumnDrag` | `column-can-drag` |
| Allow dragging sorted rows | `sortedRowDrag` | `sorted-row-drag` |

Both composables return `ready`, `error`, `move(oldIndex, newIndex)`, `cancel()` and
`refresh()`. The [full API](https://github.com/Artles777/vuetable-next/blob/main/docs/drag-and-drop.md#api)
covers event payloads, and the same guide explains
[handle icons](https://github.com/Artles777/vuetable-next/blob/main/docs/drag-and-drop.md#handle-icons)
and [troubleshooting](https://github.com/Artles777/vuetable-next/blob/main/docs/drag-and-drop.md#troubleshooting).

## Compatibility

| Your app | Supported versions | Composition API plugin | Explicit import |
| --- | --- | --- | --- |
| Vue 2.6 | 2.6.14 or newer | Required | `vuetable-dnd/vue2` |
| Vue 2.7 | All 2.7 releases | Not needed | `vuetable-dnd/vue2` |
| Vue 3 | 3.5.3 or newer 3.x | Not needed | `vuetable-dnd/vue3` |

### Runtime entries

- `vuetable-dnd` detects your Vue version. Use an explicit import when your bundler
  needs a fixed target, and use the same Vue version for the table and the addon.
- ESM, CommonJS and TypeScript types are included, with entry files for older
  bundlers such as webpack 4.
- Importing only `useRowDrag` leaves out the column controller and the table wrapper.

## Build and test

See [CONTRIBUTING](https://github.com/Artles777/vuetable-dnd/blob/main/CONTRIBUTING.md)
for setup, tests, type checks and package checks.

## License

[MIT](https://github.com/Artles777/vuetable-dnd/blob/main/LICENSE)
