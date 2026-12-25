import { isVue2, nextTick, onBeforeUnmount, onBeforeUpdate, onMounted, onUpdated, readonly, ref, toRaw, watch } from "vue-demi";
import { captureDragSource, chooseDragSource, destroyDragDriver, onDriverDestroy, releaseDragSource } from "./driverLifecycle";
import { columnFilterRow, columnInsertionCandidate, trackInsertion } from "./insertionGesture";
import { decorateHandleContent } from "./handleContent";
import { createColumnPreview } from "./columnPreview";
import { mountHandleComponent, resolveHandleComponent } from "./handleIcon";

export type ColumnDragField = string | object;

export interface ColumnDragRef<Value> { value: Value; }
export type ColumnDragValue<Value> = Value | ColumnDragRef<Value> | (() => Value);

export interface ColumnDragTable<Field extends ColumnDragField = ColumnDragField> {
  $el?: Element;
  $props?: Record<string, any>;
  $slots?: Record<string, any>;
  fields?: Field[];
  columnOrder?: string[];
  fixedMode?: "edges" | "in-place";
  groupBy?: string | null;
  fieldPrefix?: string;
  headerRows?: string[];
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
  setColumnOrder?: (order: readonly string[]) => boolean;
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
  cancel: () => void;
  refresh: () => void;
  move: (oldIndex: number, newIndex: number) => boolean;
  ready: Readonly<ColumnDragRef<boolean>>;
  error: Readonly<ColumnDragRef<Error | null>>;
}

interface DriverEvent { item: HTMLElement; originalEvent?: Event; }
interface Driver { destroy: () => void; }
interface DriverOptions {
  sort: false;
  fallbackClass: string;
  setData: (dataTransfer: DataTransfer, item: HTMLElement) => void;
  draggable: string;
  handle: string;
  delay: number;
  delayOnTouchOnly: boolean;
  touchStartThreshold: number;
  fallbackTolerance: number;
  preventOnFilter: boolean;
  filter: (event: Event, item: HTMLElement) => boolean;
  onChoose: (event: DriverEvent) => void;
  onStart: (event: DriverEvent) => void;
  onEnd: (event: DriverEvent) => void;
  onUnchoose: () => void;
  onMove: (event: { dragged: HTMLElement; related: HTMLElement }) => boolean;
}
type DriverConstructor = new (header: HTMLElement, options: DriverOptions) => Driver;

interface Entry {
  identity: string;
  effectiveIndex: number;
  movable: boolean;
  segment: number;
}
interface Handle {
  cell: HTMLElement;
  button: HTMLButtonElement;
  removeListeners: () => void;
  content: { icon: unknown; renderIcon: unknown } | null;
  disposeIcon?: () => void;
  iconError: Error | null;
}

function valueOf<Value> (value: ColumnDragValue<Value> | undefined): Value | undefined {
  return typeof value === "function" ? (value as () => Value)() : value && typeof value === "object" && "value" in value ? value.value : value as Value | undefined;
}

function groupValue (value: unknown) {
  return typeof value === "string" && value.trim() !== "" || typeof value === "number" && Number.isFinite(value) ? value : null;
}

function serviceField (name: string, prefix: string) {
  return name === `${prefix}handle` || name === `${prefix}checkbox`;
}

function movableField (field: Record<string, any>, prefix: string) {
  return field.fixed !== "left" && field.fixed !== "right" && !serviceField(field.name, prefix);
}

const fallbackClass = "vuetable-column-drag-fallback";
const departureEvents = ["focusin", "pointerdown"];

function watchDeparture (ownerDocument: Document, listener: (event: Event) => void) {
  departureEvents.forEach(name => ownerDocument.addEventListener(name, listener, true));
  return () => departureEvents.forEach(name => ownerDocument.removeEventListener(name, listener, true));
}

function sameOrder (left: string[], right: string[]) {
  return left.length === right.length && left.every((identity, index) => identity === right[index]);
}

function captureValues (values: unknown[]) {
  const captured: unknown[] = [];
  const seen = new Set<object>();
  function capture (value: unknown) {
    const raw = toRaw(value);
    captured.push(raw);
    if (!raw || typeof raw !== "object" || seen.has(raw) || typeof Node !== "undefined" && raw instanceof Node) return;
    seen.add(raw);
    const keys = Object.keys(value as object);
    captured.push(keys.length);
    keys.forEach(key => { captured.push(key); capture((value as Record<string, unknown>)[key]); });
  }
  values.forEach(capture);
  return captured;
}

export function useColumnDrag<Field extends ColumnDragField = ColumnDragField> (
  tableRef: ColumnDragRef<ColumnDragTable<Field> | null | undefined>,
  options: ColumnDragOptions<Field> = {}
): ColumnDragResult {
  const ready = ref(false);
  const error = ref<Error | null>(null);
  let mounted = false;
  let disposed = false;
  let generation = 0;
  let queued = false;
  let invalidated = false;
  let pickup: HTMLElement | null = null;
  let driver: Driver | undefined;
  let driverLifecycle: { document: Document; stop: () => void } | undefined;
  let constructor: DriverConstructor | undefined;
  let pending: Promise<void> | undefined;
  let retryDriver = true;
  let configurationError: Error | null = null;
  let driverError: Error | null = null;
  let callbackError: Error | null = null;
  let iconError: Error | null = null;
  let header: HTMLElement | null = null;
  let observedHeader: HTMLElement | null = null;
  let stopHeaderObservation: (() => void) | undefined;
  let eventRoot: Element | null = null;
  let handles: Handle[] = [];
  let focusedColumn: { identity: string; stop: () => void } | null = null;
  let awaitedMove: { identity: string; previous: string[]; order: string[]; stop: () => void } | null = null;
  let transaction: {
    driver: Driver;
    root: Element;
    header: HTMLElement;
    nodes: Node[];
    cells: HTMLElement[];
    order: string[];
    snapshot: unknown[];
    item: HTMLElement;
    gesture: ReturnType<typeof trackInsertion>;
    preview: ReturnType<typeof createColumnPreview>;
    dragImage: HTMLCanvasElement;
    fallbackStyle: HTMLStyleElement;
  } | null = null;

  function publishError () {
    const diagnostic = configurationError || driverError || iconError || callbackError;
    if (error.value?.message !== diagnostic?.message) error.value = diagnostic;
  }

  function fail (message: string) {
    if (configurationError?.message !== message) configurationError = new Error(message);
    publishError();
    return null;
  }

  function findHeader () {
    const table = tableRef.value;
    const root = table?.$el;
    if (!root || !table) return null;
    const fixedHeader = table.isFixedHeader ?? !!table.$props?.tableHeight;
    const wrapper = Array.from(root.children).find(child => child.classList.contains(fixedHeader ? "vuetable-head-wrapper" : "vuetable-body-wrapper"));
    const element = wrapper && Array.from(wrapper.children).find(child => child.tagName === "TABLE");
    const head = element && Array.from(element.children).find(child => child.tagName === "THEAD");
    if (!head) return null;
    const rows = Array.from(head.children);
    const hasGroups = !!table.tableContext?.tableLayout?.groups?.length;
    const target = rows[hasGroups ? 1 : 0] as HTMLElement | undefined;
    if (!target || target.classList.contains("vuetable-filter-row")) return null;
    const filterRow = columnFilterRow(target, leafCells(target).length);
    if (rows.length !== (hasGroups ? 2 : 1) + (filterRow ? 1 : 0) || rows.some(row => row.tagName !== "TR") ||
      hasGroups && !rows[0].classList.contains("vuetable-header-groups")) return null;
    return target;
  }

  function leafCells (target: HTMLElement) {
    return Array.from(target.children).filter(cell => !cell.classList.contains("vuetable-th-gutter")) as HTMLElement[];
  }

  function sameMembers (target: HTMLElement, nodes: Node[]) {
    const present = Array.from(target.childNodes).filter(node => !(node as Element).classList?.contains(fallbackClass) || nodes.includes(node));
    return present.length === nodes.length && present.every(node => nodes.includes(node));
  }

  function sourceLost () {
    const item = transaction?.item || pickup;
    if (!item) return false;
    return item.parentNode !== header || !handles.some(handle => handle.cell === item && handle.button.parentNode === item) ||
      !!transaction && !sameMembers(transaction.header, transaction.nodes);
  }

  function observeHeader (target: HTMLElement | null) {
    if (observedHeader === target) return;
    stopHeaderObservation?.();
    stopHeaderObservation = undefined;
    observedHeader = target;
    if (!target) return;
    const rendering = () => { if (!disposed && observedHeader === target) rememberFocus(); };
    const rendered = () => {
      if (disposed || observedHeader !== target) return;
      if (sourceLost()) destroyDriver();
      schedule();
    };
    const instance = tableRef.value as any;
    if (isVue2) {
      const findOwner = (owner: any): any => {
        for (const child of owner?.$children || []) {
          const found = findOwner(child) || (child.$el === target ? child : null);
          if (found) return found;
        }
        return null;
      };
      const owner = findOwner(instance);
      owner?.$on("hook:beforeUpdate", rendering);
      owner?.$on("hook:updated", rendered);
      stopHeaderObservation = () => {
        owner?.$off("hook:beforeUpdate", rendering);
        owner?.$off("hook:updated", rendered);
      };
      return;
    }
    const findOwner = (node: any, owner: any): any => {
      if (!node || typeof node !== "object") return null;
      if (node.el === target && node.type === "tr") return owner;
      if (node.component) return findOwner(node.component.subTree, node.component);
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          const found = findOwner(child, owner);
          if (found) return found;
        }
      }
      return null;
    };
    const owner = findOwner(instance?.$?.subTree, instance?.$);
    if (!owner) return;
    const beforeHooks = owner.bu ||= [];
    const afterHooks = owner.u ||= [];
    beforeHooks.push(rendering);
    afterHooks.push(rendered);
    stopHeaderObservation = () => {
      for (const [hooks, callback] of [[beforeHooks, rendering], [afterHooks, rendered]]) {
        const index = hooks.indexOf(callback);
        if (index >= 0) hooks.splice(index, 1);
      }
    };
  }

  function inactive (table: ColumnDragTable<Field>) {
    return !!(valueOf(options.disabled) || valueOf(options.loading) || table.loading || table.isLoading);
  }

  function reconcilable () {
    const table = tableRef.value;
    if (!table || !header || inactive(table) || table.bodySpansActive || table.tableContext?.bodySpansActive || findHeader() !== header) return false;
    const prefix = (table.$props || table).fieldPrefix || "vuetable-field-";
    return !!table.tableFields?.some(field => field.visible && movableField(field, prefix));
  }

  function context (allowInactive = false) {
    if (disposed) return null;
    const table = tableRef.value;
    const props = table?.$props || table;
    if (!table || !props || !table.$el) return null;
    if (table.bodySpansActive || table.tableContext?.bodySpansActive) return null;
    if (!allowInactive && inactive(table)) return null;
    const source = props.fields as Field[] | undefined;
    if (source !== undefined && !Array.isArray(source)) return fail("Column dragging requires fields to be an array when supplied.");
    if (props.columnOrder !== undefined && !Array.isArray(props.columnOrder)) return fail("Column dragging requires columnOrder to be an array when supplied.");
    const controlled = Array.isArray(props.columnOrder);
    if (controlled && typeof options.onReorder !== "function") return fail("Controlled column dragging requires an onReorder callback to propose columnOrder changes.");
    if (!controlled && (!("setColumnOrder" in table) || typeof table.setColumnOrder !== "function")) return fail("Uncontrolled column dragging requires table.setColumnOrder support.");
    const headerRows = props.headerRows || ["VuetableRowHeader"];
    if (!Array.isArray(headerRows) || headerRows.length !== 1 || !["VuetableRowHeader", "vuetable-row-header"].includes(headerRows[0]) ||
      ["tableHeader", "beforeHeader", "afterHeader", "tableHeaderGroups"].some(name => table.getSlot?.(name) || table.$slots?.[name])) {
      return fail("Column dragging requires the standard VuetableRowHeader without custom header rows or slots.");
    }
    const normalized = table.tableFields;
    if (!Array.isArray(normalized) || normalized.some(field => typeof field.name !== "string" || !field.name.trim()) ||
      new Set(normalized.map(field => field.name)).size !== normalized.length) {
      return fail("Column dragging requires unique, nonempty normalized string field names; component-object and duplicate identities are not supported.");
    }
    const order: string[] = normalized.map(field => field.name);
    const identities = source?.map(field => {
      const name = typeof field === "string" ? field : field && (field as Record<string, unknown>).name;
      return typeof name === "string" ? name.replace("__", props.fieldPrefix || "vuetable-field-") : null;
    });
    if (identities && (identities.some(identity => !identity || !identity.trim()) || new Set(identities).size !== source!.length)) {
      return fail("Column dragging requires unique, nonempty normalized string field names; component-object and duplicate identities are not supported.");
    }
    if (identities && (normalized.length !== source!.length || order.some(identity => !identities.includes(identity)))) {
      return fail("Column dragging cannot reconcile explicit fields with the rendered table fields.");
    }
    const fields = source && identities ? order.map(identity => source[identities.indexOf(identity)]) : normalized.slice() as Field[];
    const target = findHeader();
    if (!target) return fail("Column dragging requires an own standard leaf header.");
    const visible = normalized.filter(field => field.visible);
    const cells = leafCells(target);
    const gutter = Array.from(target.children).filter(cell => cell.classList.contains("vuetable-th-gutter"));
    if (cells.length !== visible.length || cells.some(cell => cell.tagName !== "TH" || (cell as HTMLTableCellElement).colSpan !== 1 || (cell as HTMLTableCellElement).rowSpan !== 1 || cell.querySelector("th,td,tr")) ||
      gutter.length > 1 || gutter.some(cell => cell.tagName !== "TH" || cell !== target.lastElementChild) || gutter.length !== Number(!!table.scrollVisible)) {
      return fail("Column dragging does not support spanning, extra or nonstandard header cells.");
    }
    const mappedCells = transaction?.header === target ? transaction.cells : cells;
    if (visible.some((field, index) => {
      const cell = mappedCells[index];
      if (cell?.id === `_${field.name}`) return false;
      const suffix = field.name.replace(/([A-Z])/g, (character: string) => `_${character.toLowerCase()}`).replace(" ", "_").replace(".", "_");
      const kind = field.name.startsWith(props.fieldPrefix || "vuetable-field-") ? "component" : "slot";
      const className = `vuetable-th-${kind}-${suffix}`;
      return !cell?.classList.contains(className) || mappedCells.filter(candidate => candidate.classList.contains(className)).length !== 1;
    })) return fail("Column dragging cannot safely map the standard leaf cells to visible table field order.");
    let segment = 0;
    let previousGroup: unknown;
    let previousBlocked = false;
    let previousEffectiveIndex = -1;
    const prefix = props.fieldPrefix || "vuetable-field-";
    const entries: Entry[] = visible.map((field, index) => {
      const group = props.groupBy == null ? null : groupValue(Object.prototype.hasOwnProperty.call(field, props.groupBy) ? field[props.groupBy] : null);
      const movable = movableField(field, prefix);
      const effectiveIndex = order.indexOf(field.name);
      const hiddenBarrier = normalized.slice(previousEffectiveIndex + 1, effectiveIndex).some(candidate =>
        candidate.fixed === "left" || candidate.fixed === "right" || serviceField(candidate.name, prefix));
      if (index && (group !== previousGroup || !movable || previousBlocked || hiddenBarrier)) segment++;
      previousGroup = group;
      previousBlocked = !movable;
      previousEffectiveIndex = effectiveIndex;
      return { identity: field.name as string, effectiveIndex, movable, segment };
    });
    const snapshot = captureValues([props.fixedMode, props.groupBy, props.fieldPrefix, props.headerRows, props.sortOrder, table.order, table.sortOrder,
      props.columnOrder, source, normalized, table.bodyRevision, table.tableContext?.columnRevision, options.onReorder, options.canDrag,
      "setColumnOrder" in table ? table.setColumnOrder : undefined,
      table.tableCss?.columnDragIcon, table.tableCss?.columnDragPosition, table.tableCss?.handleIcon, table.tableCss?.renderIcon,
      table.getSlot?.("default"), ...order.flatMap(identity => [table.tableContext?.getColumnSlot?.(identity), table.tableContext?.getColumnSlot?.(identity, true)]),
      ...entries.map(entry => options.canDrag?.(fields[entry.effectiveIndex], entry.effectiveIndex))]);
    configurationError = null;
    publishError();
    return { table, controlled, fields, order, entries, header: target, cells, snapshot };
  }

  function destroyDriver () {
    generation++;
    ready.value = false;
    pickup = null;
    const previous = driver;
    const lifecycle = driverLifecycle;
    driver = undefined;
    driverLifecycle = undefined;
    restore();
    try { destroyDragDriver(previous, lifecycle?.document); } finally { lifecycle?.stop(); }
  }

  function restore () {
    const previous = transaction;
    transaction = null;
    if (!previous) return;
    previous.preview.stop();
    previous.dragImage.remove();
    previous.fallbackStyle.remove();
    previous.gesture.stop();
    Array.from(previous.header.children).forEach(node => { if (node.classList.contains(fallbackClass) && !previous.nodes.includes(node)) node.remove(); });
    const retained = previous.nodes.filter(node => node.parentNode === previous.header);
    for (let index = retained.length - 2; index >= 0; index--) {
      if (retained[index].compareDocumentPosition(retained[index + 1]) & Node.DOCUMENT_POSITION_PRECEDING) previous.header.insertBefore(retained[index], retained[index + 1]);
    }
  }

  function cancel () {
    if (!transaction) return;
    destroyDriver();
    schedule();
  }

  function focusedElement (ownerDocument: Document) {
    let active = ownerDocument.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  function focusedGrip () {
    return handles.find(handle => handle.button === focusedElement(handle.button.ownerDocument))?.button;
  }

  function forgetFocus () {
    focusedColumn?.stop();
    focusedColumn = null;
  }

  function forgetMove () {
    awaitedMove?.stop();
    awaitedMove = null;
  }

  function rememberFocus () {
    const button = focusedGrip();
    const identity = button?.getAttribute("data-column-identity");
    if (!button || !identity) return;
    forgetFocus();
    focusedColumn = { identity, stop: watchDeparture(button.ownerDocument, forgetFocus) };
  }

  function awaitMove (identity: string, previous: string[], order: string[], ownerDocument: Document) {
    forgetMove();
    awaitedMove = { identity, previous, order, stop: watchDeparture(ownerDocument, event => {
      if (event.type === "pointerdown" || focusedGrip()?.getAttribute("data-column-identity") !== identity) forgetMove();
    }) };
  }

  function revealGrip (button: HTMLButtonElement) {
    button.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const headWrapper = button.closest(".vuetable-head-wrapper");
    const bodyWrapper = headWrapper && Array.from(headWrapper.parentElement!.children).find(child => child.classList.contains("vuetable-body-wrapper"));
    if (bodyWrapper) bodyWrapper.scrollLeft = headWrapper!.scrollLeft;
  }

  function restoreFocus (order: string[]) {
    const accepted = !!awaitedMove && sameOrder(order, awaitedMove.order);
    if (awaitedMove && !accepted && !sameOrder(order, awaitedMove.previous)) forgetMove();
    const previous = focusedColumn;
    const button = previous && handles.find(handle => handle.button.getAttribute("data-column-identity") === previous.identity)?.button;
    const active = button && focusedElement(button.ownerDocument);
    const departed = !!active && active !== button!.ownerDocument.body && !handles.some(handle => handle.button === active);
    if (button?.disabled && !departed) return;
    const reveal = accepted && awaitedMove?.identity === previous?.identity;
    if (accepted) forgetMove();
    forgetFocus();
    if (!button || departed) return;
    button.focus({ preventScroll: true });
    if (reveal) revealGrip(button);
  }

  function clearDecoration () {
    rememberFocus();
    handles.forEach(handle => { handle.disposeIcon?.(); handle.removeListeners(); handle.button.remove(); });
    handles = [];
    iconError = null;
    publishError();
  }

  function onOtherDrag (event: Event) {
    if ((event as CustomEvent).detail?.kind === "row") cancel();
  }

  function bindEvents (root: Element | null) {
    if (root === eventRoot) return;
    eventRoot?.removeEventListener("vuetable-dnd-start", onOtherDrag);
    eventRoot = root;
    eventRoot?.addEventListener("vuetable-dnd-start", onOtherDrag);
  }

  function permitted (current: NonNullable<ReturnType<typeof context>>, oldIndex: number, newIndex: number) {
    const source = current.entries[oldIndex];
    const target = current.entries[newIndex];
    return !!source && !!target && source.movable && target.movable && source.segment === target.segment &&
      (!options.canDrag || options.canDrag(current.fields[source.effectiveIndex], source.effectiveIndex));
  }

  function notify (current: NonNullable<ReturnType<typeof context>>, oldIndex: number, newIndex: number, keyboard = false) {
    if (oldIndex === newIndex || !permitted(current, oldIndex, newIndex)) return false;
    const entry = current.entries[oldIndex];
    const segment = current.entries.filter(candidate => candidate.segment === entry.segment);
    const reordered = segment.slice();
    const start = segment.indexOf(entry);
    const finish = segment.indexOf(current.entries[newIndex]);
    reordered.splice(finish, 0, reordered.splice(start, 1)[0]);
    const fields = current.fields.slice();
    const order = current.order.slice();
    segment.forEach((candidate, index) => {
      fields[candidate.effectiveIndex] = current.fields[reordered[index].effectiveIndex];
      order[candidate.effectiveIndex] = reordered[index].identity;
    });
    if (keyboard) awaitMove(entry.identity, current.order, order.slice(), current.header.ownerDocument);
    if (!current.controlled && current.table.setColumnOrder?.(order) !== true) {
      if (keyboard) forgetMove();
      return false;
    }
    options.onReorder?.({ fields, order, oldIndex: entry.effectiveIndex, newIndex: current.entries[newIndex].effectiveIndex });
    callbackError = null;
    publishError();
    return true;
  }

  function move (oldIndex: number, newIndex: number, keyboard = false) {
    if (disposed || !Number.isInteger(oldIndex) || !Number.isInteger(newIndex)) return false;
    cancel();
    const current = context();
    if (!current) return false;
    return notify(current, current.entries.findIndex(entry => entry.effectiveIndex === oldIndex), current.entries.findIndex(entry => entry.effectiveIndex === newIndex), keyboard);
  }

  function decorate (current: NonNullable<ReturnType<typeof context>>) {
    rememberFocus();
    const css = current.table.tableCss || {};
    const position = css.columnDragPosition === "right" ? "right" : "left";
    const value = css.columnDragIcon === undefined ? css.handleIcon : css.columnDragIcon;
    const icon = value && typeof value === "object" ? toRaw(value) : value;
    const component = resolveHandleComponent(icon);
    const renderIcon = css.renderIcon;
    handles = handles.filter(handle => {
      const index = current.cells.indexOf(handle.cell);
      if (index >= 0 && current.entries[index].movable && handle.button.parentNode === handle.cell) return true;
      handle.disposeIcon?.();
      handle.removeListeners();
      handle.button.remove();
      return false;
    });
    current.cells.forEach((cell, index) => {
      if (!current.entries[index].movable) return;
      let handle = handles.find(candidate => candidate.cell === cell);
      if (!handle) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "vuetable-column-drag-handle";
        button.style.touchAction = "none";
        button.setAttribute("aria-label", "Drag to reorder column. Alt + Arrow Left or Right to move.");
        const stopClick = (event: Event) => event.stopPropagation();
        const keydown = (event: KeyboardEvent) => {
          if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const before = context();
          if (!before) return;
          const oldIndex = before.cells.indexOf(cell);
          const newIndex = oldIndex + (event.key === "ArrowLeft" ? -1 : 1);
          if (!permitted(before, oldIndex, newIndex)) return;
          move(before.entries[oldIndex].effectiveIndex, before.entries[newIndex].effectiveIndex, true);
          schedule();
        };
        button.addEventListener("click", stopClick);
        button.addEventListener("dblclick", stopClick);
        button.addEventListener("keydown", keydown);
        handle = { cell, button, content: null, iconError: null, removeListeners: () => {
          button.removeEventListener("click", stopClick);
          button.removeEventListener("dblclick", stopClick);
          button.removeEventListener("keydown", keydown);
        } };
        handles.push(handle);
      }
      handle.button.setAttribute("data-column-drag-position", position);
      if (position === "right") {
        if (cell.lastChild !== handle.button) cell.appendChild(handle.button);
      } else if (cell.firstChild !== handle.button) cell.insertBefore(handle.button, cell.firstChild);
      if (!handle.content || handle.content.icon !== icon || !component && handle.content.renderIcon !== renderIcon) {
        handle.disposeIcon?.();
        handle.disposeIcon = undefined;
        handle.content = { icon, renderIcon };
        handle.button.textContent = "";
        const classes = ["column-drag-icon", typeof icon === "string" && icon.trim() ? icon : ""].filter(Boolean);
        try {
          if (component) {
            const host = cell.ownerDocument.createElement("span");
            host.setAttribute("data-vuetable-handle-icon", "");
            host.setAttribute("data-vuetable-handle-component", "");
            handle.button.appendChild(host);
            handle.disposeIcon = mountHandleComponent(component, host, current.table);
          } else if (typeof renderIcon === "function") {
            const html = renderIcon.call(css, classes, "");
            if (typeof html === "string") handle.button.innerHTML = html;
          } else if (classes.length > 1) {
            const element = cell.ownerDocument.createElement("i");
            element.className = classes.join(" ");
            handle.button.appendChild(element);
          }
          handle.iconError = null;
        } catch (failure) {
          handle.iconError = failure instanceof Error ? failure : new Error(String(failure));
        }
        const disposeIcon = handle.disposeIcon;
        const stopContent = decorateHandleContent(handle.button, Array.from(handle.button.childNodes));
        handle.disposeIcon = () => { stopContent(); disposeIcon?.(); };
      }
      const entry = current.entries[index];
      handle.button.disabled = inactive(current.table) || !permitted(current, index, index);
      handle.button.setAttribute("data-column-identity", entry.identity);
    });
    iconError = handles.find(handle => handle.iconError)?.iconError || null;
    publishError();
    restoreFocus(current.order);
  }

  function bind () {
    if (disposed || !mounted || transaction) return;
    observeHeader(findHeader());
    let current: ReturnType<typeof context>;
    try { current = context(true); } catch (failure) {
      if (invalidated) destroyDriver();
      throw failure;
    }
    invalidated = false;
    bindEvents(tableRef.value?.$el || null);
    if (!current || !current.entries.some(entry => entry.movable)) {
      destroyDriver();
      clearDecoration();
      header = null;
      return;
    }
    if (header !== current.header) {
      retryDriver = true;
      destroyDriver();
      clearDecoration();
      header = current.header;
    }
    if (inactive(current.table)) {
      destroyDriver();
      decorate(current);
      return;
    }
    decorate(current);
    if (!constructor) {
      if (!pending && retryDriver) {
        retryDriver = false;
        // @ts-ignore
        pending = import("sortablejs").then(module => {
          constructor = module.default as unknown as DriverConstructor;
          driverError = null;
          publishError();
        }).catch(() => {
          if (!disposed) {
            driverError = new Error("Column dragging requires the optional peer sortablejs. Install sortablejs to enable pointer dragging.");
            publishError();
          }
        }).finally(() => { pending = undefined; if (constructor) schedule(); });
      }
      return;
    }
    if (driver) { ready.value = true; return; }
    const epoch = generation;
    const valid = () => !disposed && !invalidated && generation === epoch;
    const ownerDocument = current.header.ownerDocument;
    driverLifecycle = { document: ownerDocument, stop: onDriverDestroy(ownerDocument, requested => {
      if (transaction && transaction.driver !== requested) cancel();
    }) };
    driver = new constructor(current.header, {
      sort: false,
      fallbackClass,
      setData: (dataTransfer, item) => {
        try {
          dataTransfer.setData("Text", item.textContent || "");
          if (transaction?.item === item) dataTransfer.setDragImage(transaction.dragImage, 0, 0);
        } catch (failure) {
          callbackError = failure instanceof Error ? failure : new Error(String(failure));
          publishError();
        }
      },
      draggable: ">th:not(.vuetable-th-gutter)",
      handle: ".vuetable-column-drag-handle",
      delay: 150,
      delayOnTouchOnly: true,
      touchStartThreshold: 4,
      fallbackTolerance: 4,
      preventOnFilter: false,
      filter: (event, item) => {
        const current = valid() ? context() : null;
        const handle = event.target instanceof Element ? event.target.closest(".vuetable-column-drag-handle") : null;
        const index = current?.cells.indexOf(item) ?? -1;
        const rejected = !current || handle?.parentElement !== item || !permitted(current, index, index);
        if (!rejected) {
          pickup = item;
          captureDragSource(driver!, item, event);
        }
        return rejected;
      },
      onChoose: ({ item, originalEvent }) => {
        if (!valid()) return;
        pickup = null;
        const current = context();
        const index = current?.cells.indexOf(item) ?? -1;
        if (!current || !permitted(current, index, index)) return;
        eventRoot?.dispatchEvent(new CustomEvent("vuetable-dnd-start", { detail: { kind: "column" } }));
        rememberFocus();
        const preview = createColumnPreview(current.table.$el as HTMLElement, item, undefined, () => columnFilterRow(current.header, current.cells.length));
        const sourceBounds = item.getBoundingClientRect();
        const segment = current.entries.filter(entry => entry.movable && entry.segment === current.entries[index].segment);
        const source = { left: sourceBounds.left, right: sourceBounds.right, pointerX: sourceBounds.left,
          firstIndex: current.entries.indexOf(segment[0]), lastIndex: current.entries.indexOf(segment[segment.length - 1]) };
        const dragImage = ownerDocument.createElement("canvas");
        dragImage.width = dragImage.height = 1;
        dragImage.setAttribute("data-vuetable-column-drag-image", "");
        dragImage.setAttribute("aria-hidden", "true");
        dragImage.style.cssText = "position:fixed;left:-10000px;top:-10000px;pointer-events:none;width:1px;height:1px";
        const fallbackStyle = ownerDocument.createElement("style");
        fallbackStyle.setAttribute("data-vuetable-column-drag-style", "");
        fallbackStyle.textContent = `.${fallbackClass}{visibility:hidden!important}`;
        ownerDocument.body.appendChild(dragImage);
        ownerDocument.head.appendChild(fallbackStyle);
        transaction = { driver: driver!, root: current.table.$el!, header: current.header, nodes: Array.from(current.header.childNodes), cells: current.cells,
          order: current.order.slice(), snapshot: current.snapshot, item, preview, dragImage, fallbackStyle,
          gesture: trackInsertion(item, (point, target) => {
            if (!transaction) return null;
            const candidate = columnInsertionCandidate(transaction.root as HTMLElement, transaction.header, transaction.cells, item, point, target, source);
            return candidate && [current.entries[candidate.related], current.entries[candidate.index]].every(entry =>
              entry && entry.movable && entry.segment === current.entries[index].segment) ? candidate : null;
          }, cancel, { initialEvent: originalEvent, acceptDragover: true, valid: () => {
            const bounds = item.getBoundingClientRect();
            return bounds.right - bounds.left === source.right - source.left;
          }, start: point => {
            source.pointerX = point?.x ?? source.left;
            preview.start(point);
          }, candidate: allowed => preview.setAllowed(allowed), move: point => {
            try { preview.move(point); } catch (failure) {
              callbackError = failure instanceof Error ? failure : new Error(String(failure));
              publishError();
              cancel();
            }
          } }) };
        chooseDragSource(driver!);
      },
      onStart: ({ item }) => {
        if (!valid() || transaction?.item !== item) { cancel(); return; }
        try { transaction.gesture.start(); } catch (failure) {
          callbackError = failure instanceof Error ? failure : new Error(String(failure));
          publishError();
          cancel();
        }
      },
      onMove: () => false,
      onEnd: ({ item, originalEvent }) => {
        if (!valid() || !transaction) return;
        const previous = transaction;
        try {
          releaseDragSource(previous.driver);
          const ordered = leafCells(previous.header);
          const oldIndex = previous.cells.indexOf(item);
          const newIndex = previous.gesture.finish(originalEvent);
          const validOrder = previous.item === item && sameMembers(previous.header, previous.nodes) &&
            ordered.length === previous.cells.length && ordered.every((cell, index) => cell === previous.cells[index]);
          restore();
          const current = validOrder ? context() : null;
          const accepted = current && valid() && previous.root === current.table.$el && previous.header === current.header &&
            previous.order.length === current.order.length && previous.order.every((identity, index) => identity === current.order[index]) &&
            previous.snapshot.length === current.snapshot.length && previous.snapshot.every((value, index) => Object.is(value, current.snapshot[index]));
          if (accepted && newIndex !== null) notify(current, oldIndex, newIndex);
        } catch (failure) {
          callbackError = failure instanceof Error ? failure : new Error(String(failure));
          publishError();
        } finally { if (transaction === previous) restore(); releaseDragSource(previous.driver); schedule(); }
      },
      onUnchoose: () => {
        const previous = transaction;
        void nextTick(() => { if (valid() && previous && transaction === previous) cancel(); });
      }
    });
    ready.value = true;
  }

  function schedule () {
    if (!mounted || disposed || queued) return;
    queued = true;
    void nextTick().then(() => nextTick()).then(() => { queued = false; bind(); });
  }

  function refresh () {
    retryDriver = true;
    cancel();
    destroyDriver();
    schedule();
  }

  function invalidate () {
    retryDriver = true;
    invalidated = true;
    cancel();
    if (pickup || !reconcilable()) destroyDriver();
    schedule();
  }

  watch(() => tableRef.value, () => { cancel(); destroyDriver(); clearDecoration(); forgetFocus(); forgetMove(); header = null; observeHeader(null); bindEvents(null); schedule(); }, { flush: "sync" });
  watch(() => tableRef.value?.$el, refresh, { deep: false, flush: "sync" });
  watch(() => {
    const table = tableRef.value;
    const props = table?.$props || table;
    const source = props?.fields;
    const normalized = table?.tableFields;
    return [source, normalized, props?.columnOrder, props?.fixedMode, props?.groupBy, props?.fieldPrefix, props?.headerRows, props?.sortOrder,
      table?.order, table?.sortOrder, table?.isFixedHeader, table?.scrollVisible,
      table && "loading" in table ? table.loading : undefined, table && "isLoading" in table ? table.isLoading : undefined,
      table?.bodyRevision, table?.bodySpansActive, table?.tableContext?.bodySpansActive, table?.tableContext?.columnRevision, options.onReorder, options.canDrag,
      table?.tableCss?.columnDragIcon, table?.tableCss?.columnDragPosition, table?.tableCss?.handleIcon, table?.tableCss?.renderIcon,
      table && "setColumnOrder" in table ? table.setColumnOrder : undefined,
      valueOf(options.disabled), valueOf(options.loading), normalized?.map((field, index) => {
        const original: Field | undefined = Array.isArray(source) ? source.find((definition: Field) => {
          const name = typeof definition === "string" ? definition : (definition as Record<string, unknown>)?.name;
          return typeof name === "string" && name.replace("__", props?.fieldPrefix || "vuetable-field-") === field.name;
        }) : field as Field;
        return original !== undefined && options.canDrag?.(original, index);
      })];
  }, invalidate, { deep: true, flush: "sync" });
  onMounted(() => { mounted = true; schedule(); });
  onBeforeUpdate(cancel);
  onUpdated(schedule);
  onBeforeUnmount(() => {
    disposed = true;
    cancel();
    destroyDriver();
    clearDecoration();
    forgetFocus();
    forgetMove();
    bindEvents(null);
    observeHeader(null);
    header = null;
  });
  return { cancel, refresh, move, ready: readonly(ready), error: readonly(error) };
}
