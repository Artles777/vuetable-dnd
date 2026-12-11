export type RowDragId = string | number;

export interface RowDragRef<Value> {
  value: Value;
}

export type RowDragValue<Value> = Value | RowDragRef<Value> | (() => Value);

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
  cancel: () => void;
  refresh: () => void;
  move: (oldIndex: number, newIndex: number) => boolean;
  ready: Readonly<RowDragRef<boolean>>;
  error: Readonly<RowDragRef<Error | null>>;
}
