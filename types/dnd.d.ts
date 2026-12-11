import type { VuetableComponent, VuetableProps } from "vuetable-next";

export type RowDragId = string | number;

export interface RowDragRef<T> {
  value: T;
}

export type RowDragValue<T> = T | RowDragRef<T> | (() => T);

export interface RowDragTable<Row extends object = Record<string, any>> {
  $el?: Element;
  $props?: Record<string, any>;
  data?: Row[] | unknown;
  tableData?: Row[] | null;
  apiMode?: boolean;
  dataManager?: unknown;
  trackBy?: string;
  order?: unknown[];
  sortOrder?: unknown[];
  currentPage?: number;
  visibleDetailRows?: unknown[];
  bodyRevision?: number;
  bodySpansActive?: boolean;
  tableContext?: Record<string, any>;
  loading?: boolean;
  isLoading?: boolean;
}

export interface RowDragReorderEvent<Row extends object = Record<string, any>> {
  rows: Row[];
  row: Row;
  id: RowDragId;
  oldIndex: number;
  newIndex: number;
  nextSortOrder?: [];
}

export interface RowDragOptions<Row extends object = Record<string, any>> {
  onReorder: (event: RowDragReorderEvent<Row>) => void;
  disabled?: RowDragValue<boolean>;
  loading?: RowDragValue<boolean>;
  sortedRowDrag?: RowDragValue<"block" | "manual-on-drop">;
  canDrag?: (row: Row, index: number) => boolean;
}

export interface RowDragResult {
  cancel(): void;
  refresh(): void;
  move(oldIndex: number, newIndex: number): boolean;
  ready: Readonly<RowDragRef<boolean>>;
  error: Readonly<RowDragRef<Error | null>>;
}

export type ColumnDragField = string | object;

export interface ColumnDragRef<T> {
  value: T;
}

export type ColumnDragValue<T> = T | ColumnDragRef<T> | (() => T);

export interface ColumnDragTable<Field extends ColumnDragField = ColumnDragField> {
  $el?: Element;
  $props?: Record<string, any>;
  $slots?: Record<string, any>;
  fields?: Field[];
  columnOrder?: string[];
  setColumnOrder?: (next: readonly string[]) => boolean;
  tableFields?: Record<string, any>[];
  tableContext?: Record<string, any>;
  tableCss?: Record<string, any>;
  order?: unknown[];
  sortOrder?: unknown[];
  loading?: boolean;
  isLoading?: boolean;
  isFixedHeader?: boolean;
  scrollVisible?: boolean;
  bodyRevision?: number;
  bodySpansActive?: boolean;
  getSlot?: (name: string) => unknown;
  fixedMode?: "edges" | "in-place";
  groupBy?: string | null;
  fieldPrefix?: string;
  headerRows?: string[];
}

export interface ColumnDragReorderEvent<Field extends ColumnDragField = ColumnDragField> {
  fields: Field[];
  order: string[];
  oldIndex: number;
  newIndex: number;
}

export interface ColumnDragOptions<Field extends ColumnDragField = ColumnDragField> {
  onReorder?: (event: ColumnDragReorderEvent<Field>) => void;
  disabled?: ColumnDragValue<boolean>;
  loading?: ColumnDragValue<boolean>;
  canDrag?: (field: Field, index: number) => boolean;
}

export interface ColumnDragResult {
  cancel(): void;
  refresh(): void;
  move(oldIndex: number, newIndex: number): boolean;
  ready: Readonly<ColumnDragRef<boolean>>;
  error: Readonly<ColumnDragRef<Error | null>>;
}

export interface VuetableDraggableProps<Row extends object = Record<string, any>> extends VuetableProps<Row> {
  rows: Row[];
  disabled?: boolean;
  loading?: boolean;
  canDrag?: (row: Row, index: number) => boolean;
  columnDrag?: boolean;
  sortedRowDrag?: "block" | "manual-on-drop";
  columnCanDrag?: (field: ColumnDragField, index: number) => boolean;
}

export interface VuetableDraggableInstance<Row extends object = Record<string, any>> {
  $props: VuetableDraggableProps<Row>;
  table: (RowDragTable<Row> & ColumnDragTable) | null;
  columns: ColumnDragResult;
  cancel(): void;
  refresh(): void;
  move(oldIndex: number, newIndex: number): boolean;
  ready: boolean;
  error: Error | null;
}

export declare function useRowDrag<Row extends object = Record<string, any>>(
  tableRef: RowDragRef<RowDragTable<Row> | null | undefined>,
  options: RowDragOptions<Row>
): RowDragResult;

export declare function useColumnDrag<Field extends ColumnDragField = ColumnDragField>(
  tableRef: ColumnDragRef<ColumnDragTable<Field> | null | undefined>,
  options?: ColumnDragOptions<Field>
): ColumnDragResult;

export declare const VuetableDraggable: VuetableComponent<VuetableDraggableInstance>;
