import * as dnd from "vuetable-dnd";
import * as vue2 from "vuetable-dnd/vue2";
import * as vue3 from "vuetable-dnd/vue3";
import type { RowDragRef, RowDragTable, ColumnDragRef, ColumnDragTable, VuetableDraggableProps } from "vuetable-dnd";

interface Row { id: number; name: string; }
declare const table: RowDragRef<RowDragTable<Row> | null>;
declare const columns: ColumnDragRef<ColumnDragTable<string> | null>;
const rows = dnd.useRowDrag(table, { onReorder (event) { event.row.name.toUpperCase(); } });
const fields = dnd.useColumnDrag(columns, { onReorder (event) { event.fields[0].toUpperCase(); } });
const props: VuetableDraggableProps<Row> = { rows: [{ id: 1, name: "One" }], apiMode: false, columnDrag: true };
const entries: [typeof dnd, typeof dnd] = [vue2, vue3];
const wrapper: typeof dnd.VuetableDraggable = vue2.VuetableDraggable;
void [rows, fields, props, entries, wrapper];
