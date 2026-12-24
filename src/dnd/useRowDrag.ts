import { isVue2, nextTick, onBeforeUnmount, onBeforeUpdate, onMounted, onUpdated, readonly, ref, toRaw, watch } from "vue-demi";
import type { RowDragId, RowDragOptions, RowDragRef, RowDragResult, RowDragTable, RowDragValue } from "./types";
import { captureDragSource, chooseDragSource, destroyDragDriver, onDriverDestroy, releaseDragSource } from "./driverLifecycle";
import { insertionCandidate, trackInsertion } from "./insertionGesture";
import { decorateHandleContent } from "./handleContent";

interface DriverEvent { item: HTMLElement; originalEvent?: Event; }
interface Driver { destroy: () => void; }
interface DriverOptions {
  sort: false;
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
}
interface DriverConstructor {
  new (body: HTMLElement, options: DriverOptions): Driver;
  dragged?: Node | null;
  ghost?: Node | null;
  clone?: Node | null;
}

interface Handle {
  cell: HTMLElement;
  button: HTMLButtonElement;
  children: Node[];
  removeListeners: () => void;
}

const rowOwners = new WeakMap<HTMLElement, object>();

function valueOf<Value> (value: RowDragValue<Value> | undefined): Value | undefined {
  return typeof value === "function" ? (value as () => Value)() : value && typeof value === "object" && "value" in value ? value.value : value as Value | undefined;
}

function sameItems (left: readonly unknown[], right: readonly unknown[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function restoreOrder (root: HTMLElement, nodes: Node[]) {
  const positions = new Map(nodes.map((node, index) => [node, index]));
  const current = Array.from(root.childNodes).filter(node => positions.has(node));
  const order = current.map(node => positions.get(node)!);
  if (order.length === nodes.length && order.every((position, index) => !index || order[index - 1] < position)) return;
  const tails: number[] = [];
  const parents: number[] = [];
  order.forEach((position, index) => {
    let length = tails.findIndex(tail => order[tail] >= position);
    if (length < 0) length = tails.length;
    parents[index] = length ? tails[length - 1] : -1;
    tails[length] = index;
  });
  const stable = new Set<Node>();
  for (let index = tails[tails.length - 1]; index >= 0; index = parents[index]) stable.add(current[index]);
  const { activeElement: active, body: page } = root.ownerDocument;
  let previous: Node | null = null;
  for (const node of nodes) {
    const anchor: Node | null = previous ? previous.nextSibling : root.firstChild;
    if (!stable.has(node) && anchor !== node) root.insertBefore(node, anchor);
    previous = node;
  }
  if (active !== page && root.contains(active) && root.ownerDocument.activeElement === page) (active as HTMLElement).focus({ preventScroll: true });
}

export function useRowDrag<Row extends object = Record<string, any>> (
  tableRef: RowDragRef<RowDragTable<Row> | null | undefined>,
  options: RowDragOptions<Row>
): RowDragResult {
  const ready = ref(false);
  const error = ref<Error | null>(null);
  let disposed = false;
  let mounted = false;
  let generation = 0;
  let driver: Driver | undefined;
  let driverLifecycle: { document: Document; stop: () => void } | undefined;
  let body: HTMLElement | null = null;
  let eventRoot: Element | null = null;
  let live: HTMLElement | null = null;
  let handles: Handle[] = [];
  let queued = false;
  let constructor: DriverConstructor | undefined;
  let pending: Promise<void> | undefined;
  let retryDriver = true;
  let driverError: Error | null = null;
  let callbackError: Error | null = null;
  let ownershipError: Error | null = null;
  const ownership = {};
  let rendered: { table: RowDragTable<Row>; body: HTMLElement; rows: Row[]; ids: RowDragId[]; main: HTMLElement[] } | null = null;
  let observedTable: RowDragTable<Row> | null | undefined;
  let stopRenderObservation: (() => void) | undefined;
  let stopGestureObservation: (() => void) | undefined;
  let stalePick = false;
  let focusedRow: { table: RowDragTable<Row>; id: RowDragId; stop: () => void } | null = null;
  let awaitedMove: { table: RowDragTable<Row>; previous: RowDragId[]; ids: RowDragId[]; newIndex: number; sorted: boolean } | null = null;
  let proposalRevision = 0;
  let renderRevision = 0;
  let transaction: {
    driver: Driver;
    body: HTMLElement;
    nodes: Node[];
    renderRevision: number;
    main: HTMLElement[];
    rows: Row[];
    ids: RowDragId[];
    sort: unknown[];
    item: HTMLElement;
    gesture: ReturnType<typeof trackInsertion>;
  } | null = null;

  function publishError () {
    const diagnostic = ownershipError || driverError || callbackError;
    if (error.value?.message !== diagnostic?.message) error.value = diagnostic;
  }

  function sortSnapshot (table: RowDragTable<Row>) {
    const descriptors = table.order ?? (table.$props || table).sortOrder;
    return Array.isArray(descriptors) ? descriptors.flatMap(descriptor => {
      const sort = descriptor as Record<string, unknown> | null;
      return [sort?.field, sort?.sortField, sort?.direction];
    }) : [];
  }

  function available () {
    const table = tableRef.value;
    const props = table?.$props || table;
    const rows = props?.data;
    const sort = table ? sortSnapshot(table) : [];
    return !table || !props || props.apiMode !== false || props.dataManager || !Array.isArray(rows) ||
      valueOf(options.disabled) || valueOf(options.loading) || table.loading || table.isLoading ||
      table.bodySpansActive || table.tableContext?.bodySpansActive ||
      sort.length && valueOf(options.sortedRowDrag) !== "manual-on-drop" ? null : { table, rows: rows as unknown[], trackBy: props.trackBy || "id", sort };
  }

  function context () {
    const current = available();
    if (!current) return null;
    const { table, rows, trackBy, sort } = current;
    if (!Array.isArray(table.tableData) || table.tableData.length !== rows.length ||
      rows.some((row, index) => !row || typeof row !== "object" || toRaw(row) !== toRaw(table.tableData![index]))) return null;
    const ids = rows.map(row => (row as Record<string, unknown>)[trackBy]);
    if (ids.some(id => typeof id !== "string" && (typeof id !== "number" || !Number.isFinite(id))) || new Set(ids).size !== ids.length) return null;
    return { table, rows: rows as Row[], ids: ids as RowDragId[], sort };
  }

  function findBody () {
    const root = tableRef.value?.$el;
    if (!root) return null;
    const wrapper = Array.from(root.children).find(child => child.classList.contains("vuetable-body-wrapper"));
    const table = wrapper && Array.from(wrapper.children).find(child => child.tagName === "TABLE");
    return table && Array.from(table.children).find(child => child.tagName === "TBODY") as HTMLElement | null || null;
  }

  function mainRows (target: HTMLElement) {
    return Array.from(target.children).filter(child => child.tagName === "TR" && child.hasAttribute("item-index")) as HTMLElement[];
  }

  function mappedRows () {
    const current = context();
    if (!current || !body || body !== findBody() || rowOwners.get(body) !== ownership) return null;
    const main = mainRows(body);
    if (main.length !== current.rows.length || main.some((node, index) => node.getAttribute("item-index") !== String(index))) return null;
    if (!rendered || rendered.table !== current.table || rendered.body !== body || rendered.rows.length !== current.rows.length ||
      current.rows.some((row, index) => toRaw(row) !== toRaw(rendered!.rows[index]) || current.ids[index] !== rendered!.ids[index] || main[index] !== rendered!.main[index])) return null;
    return { ...current, main };
  }

  function releaseBody () {
    if (body && rowOwners.get(body) === ownership) rowOwners.delete(body);
    if (rendered?.body === body) rendered = null;
  }

  function observeRender () {
    const table = tableRef.value;
    if (observedTable === table) return;
    stopRenderObservation?.();
    stopRenderObservation = undefined;
    observedTable = table;
    rendered = null;
    if (!table) return;
    let rendering: { rows: Row[]; ids: RowDragId[] } | null = null;
    const before = () => {
      renderRevision++;
      clearHandles();
      const rows = table.tableData;
      const trackBy = (table.$props || table).trackBy || "id";
      rendering = Array.isArray(rows) ? { rows: rows.slice(), ids: rows.map(row => (row as Record<string, RowDragId>)[trackBy]) } : null;
    };
    const after = () => {
      if (disposed || tableRef.value !== table) return;
      const target = findBody();
      const main = target ? mainRows(target) : [];
      if (target && rendering && main.length === rendering.rows.length) rendered = { table, body: target, main, ...rendering };
      schedule();
    };
    const instance = table as any;
    if (isVue2) {
      instance.$on?.("hook:beforeUpdate", before);
      instance.$on?.("hook:updated", after);
      stopRenderObservation = () => {
        instance.$off?.("hook:beforeUpdate", before);
        instance.$off?.("hook:updated", after);
      };
      instance.$forceUpdate?.();
    } else {
      const target = findBody();
      const findOwner = (node: any, owner: any): any => {
        if (!node || typeof node !== "object") return null;
        if (node.el === target && node.type === "tbody") return owner;
        if (node.component) return findOwner(node.component.subTree, node.component);
        if (Array.isArray(node.children)) {
          for (const child of node.children) {
            const found = findOwner(child, owner);
            if (found) return found;
          }
        }
        return null;
      };
      const owner = findOwner(instance.$?.subTree, instance.$);
      if (owner) {
        const beforeHooks = owner.bu ||= [];
        const afterHooks = owner.u ||= [];
        beforeHooks.push(before);
        afterHooks.push(after);
        stopRenderObservation = () => {
          for (const [hooks, callback] of [[beforeHooks, before], [afterHooks, after]]) {
            const index = hooks.indexOf(callback);
            if (index >= 0) hooks.splice(index, 1);
          }
        };
        void nextTick(() => { if (!disposed && tableRef.value === table) owner.update(); });
      }
    }
  }

  function discardClones (root: HTMLElement) {
    [constructor?.ghost, constructor?.clone].forEach(node => {
      if (node && node !== constructor?.dragged && node.parentNode === root) root.removeChild(node);
    });
  }

  function restore () {
    stopGestureObservation?.();
    stopGestureObservation = undefined;
    const previous = transaction;
    transaction = null;
    if (!previous) return;
    previous.gesture.stop();
    discardClones(previous.body);
    const owned = new Set<Node>(previous.renderRevision === renderRevision ? previous.main : []);
    if (owned.size) mainRows(previous.body).forEach(node => { if (!owned.has(node)) previous.body.removeChild(node); });
    restoreOrder(previous.body, previous.nodes.filter(node => node.parentNode === previous.body || owned.has(node)));
  }

  function destroyDriver () {
    generation++;
    ready.value = false;
    const previous = driver;
    const lifecycle = driverLifecycle;
    driver = undefined;
    driverLifecycle = undefined;
    restore();
    if (previous && body) discardClones(body);
    try { destroyDragDriver(previous, lifecycle?.document); } finally { lifecycle?.stop(); }
  }

  function cancel () {
    if (!transaction) return;
    destroyDriver();
    schedule();
  }

  function forgetFocus () {
    focusedRow?.stop();
    focusedRow = null;
  }

  function rememberFocus () {
    const handle = handles.find(({ button }) => button === button.ownerDocument.activeElement);
    const position = handle && rendered ? rendered.main.indexOf(handle.cell.parentElement!) : -1;
    if (!handle || !rendered || position < 0) return;
    forgetFocus();
    const ownerDocument = handle.button.ownerDocument;
    const events = ["focusin", "pointerdown"];
    events.forEach(name => ownerDocument.addEventListener(name, forgetFocus, true));
    focusedRow = { table: rendered.table, id: rendered.ids[position], stop: () => events.forEach(name => ownerDocument.removeEventListener(name, forgetFocus, true)) };
  }

  function focusRow (row: HTMLElement | undefined, preventScroll = false) {
    const button = handles.find(candidate => candidate.cell.parentElement === row)?.button;
    const active = button?.ownerDocument.activeElement;
    if (!button || active && active !== button.ownerDocument.body && !handles.some(candidate => candidate.button === active)) return;
    button.focus({ preventScroll });
  }

  function restoreFocus (current: NonNullable<ReturnType<typeof mappedRows>>) {
    const previous = focusedRow;
    if (!previous) return;
    forgetFocus();
    if (previous.table === current.table) focusRow(current.main[current.ids.indexOf(previous.id)], true);
  }

  function clearHandles () {
    rememberFocus();
    handles.forEach(releaseHandle);
    handles = [];
  }

  function clearDecoration () {
    clearHandles();
    live?.remove();
    live = null;
  }

  function announceMove (newIndex: number, total: number) {
    if (live) live.textContent = `Row moved to position ${newIndex + 1} of ${total}.`;
    awaitedMove = null;
  }

  function settleAwaitedMove () {
    const expected = awaitedMove;
    const current = expected && mappedRows();
    if (!expected || !current) return;
    if (expected.table === current.table && sameItems(current.ids, expected.ids) && !(expected.sorted && current.sort.length)) announceMove(expected.newIndex, current.rows.length);
    else if (expected.table !== current.table || !sameItems(current.ids, expected.previous)) awaitedMove = null;
  }

  function releaseHandle ({ cell, button, children, removeListeners }: Handle) {
    removeListeners();
    if (button.parentNode === cell) button.replaceWith(...children.filter(child => child.parentNode === button));
  }

  function onOtherDrag (event: Event) {
    if ((event as CustomEvent).detail?.kind === "column") cancel();
  }

  function bindEvents (root: Element | null) {
    if (eventRoot === root) return;
    eventRoot?.removeEventListener("vuetable-dnd-start", onOtherDrag);
    eventRoot = root;
    eventRoot?.addEventListener("vuetable-dnd-start", onOtherDrag);
  }

  function canPick (rows: Row[], index: number) {
    return index >= 0 && index < rows.length && (!options.canDrag || options.canDrag(rows[index], index));
  }

  function notify (current: NonNullable<ReturnType<typeof context>>, oldIndex: number, newIndex: number, focus = false) {
    if (oldIndex === newIndex || !Number.isInteger(oldIndex) || !Number.isInteger(newIndex) ||
      newIndex < 0 || newIndex >= current.rows.length || !canPick(current.rows, oldIndex)) return false;
    const originalRows = current.rows.slice();
    const rows = originalRows.slice();
    const row = rows.splice(oldIndex, 1)[0];
    rows.splice(newIndex, 0, row);
    const proposedRows = current.sort.length ? rows.slice() : rows;
    const ids = current.ids.slice();
    ids.splice(newIndex, 0, ids.splice(oldIndex, 1)[0]);
    const revision = ++proposalRevision;
    awaitedMove = null;
    options.onReorder({ rows, row, id: current.ids[oldIndex], oldIndex, newIndex, ...(current.sort.length ? { nextSortOrder: [] as [] } : {}) });
    callbackError = null;
    publishError();
    if (revision === proposalRevision && (focus || current.sort.length)) {
      awaitedMove = { table: current.table, previous: current.ids, ids, newIndex, sorted: current.sort.length > 0 };
    }
    if (current.sort.length) void nextTick(() => {
      if (disposed || revision !== proposalRevision || tableRef.value !== current.table) return;
      const props = current.table.$props || current.table;
      const source = props.data;
      const displayed = current.table.tableData;
      const sort = sortSnapshot(current.table);
      const trackBy = props.trackBy || "id";
      const accepted = !sort.length && Array.isArray(source) && Array.isArray(displayed) &&
        source.length === proposedRows.length && displayed.length === proposedRows.length && source.every((record, index) =>
        toRaw(record) === toRaw(proposedRows[index]) && toRaw(displayed[index]) === toRaw(proposedRows[index]) && record[trackBy] === ids[index]);
      if (accepted) {
        const after = mappedRows();
        if (!after) return;
        decorate();
        if (focus) focusRow(after.main[newIndex]);
        announceMove(newIndex, proposedRows.length);
        return;
      }
      const unchanged = Array.isArray(source) && Array.isArray(displayed) && source.length === originalRows.length && displayed.length === originalRows.length &&
        source.every((record, index) => toRaw(record) === toRaw(originalRows[index]) && toRaw(displayed[index]) === toRaw(originalRows[index]) && record[trackBy] === current.ids[index]) &&
        sort.length === current.sort.length && sort.every((value, index) => value === current.sort[index]);
      if (!unchanged) {
        awaitedMove = null;
        callbackError = new Error("Sorted row dragging requires accepting event.rows and event.nextSortOrder together in one atomic owner update. The owner applied a partial or different update; no rollback was attempted.");
        publishError();
      }
    });
    return true;
  }

  function move (oldIndex: number, newIndex: number, focus = false) {
    if (disposed) return false;
    cancel();
    const current = mappedRows();
    return current ? notify(current, oldIndex, newIndex, focus) : false;
  }

  function decorate () {
    const current = mappedRows();
    if (!current || !body) return;
    const cells = current.main.flatMap(row => Array.from(row.children).filter(cell => cell.classList.contains("vuetable-td-component-handle"))) as HTMLElement[];
    const retained: Handle[] = [];
    handles.forEach(handle => {
      if (cells.includes(handle.cell) && handle.button.parentNode === handle.cell) retained.push(handle);
      else releaseHandle(handle);
    });
    handles = retained;
    if (!live) {
      live = document.createElement("span");
      live.setAttribute("aria-live", "polite");
      live.setAttribute("aria-atomic", "true");
      live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
      tableRef.value?.$el?.appendChild(live);
    }
    cells.forEach(cell => {
      const index = current.main.indexOf(cell.parentElement!);
      let handle = handles.find(candidate => candidate.cell === cell);
      if (!handle) {
        const children = Array.from(cell.childNodes);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "vuetable-drag-handle";
        children.forEach(child => button.appendChild(child));
        const stopContent = decorateHandleContent(button, children);
        button.setAttribute("aria-label", "Drag to reorder row. Alt + Arrow Up or Down to move.");
        button.style.touchAction = "none";
        const stopClick = (event: Event) => event.stopPropagation();
        const keydown = (event: KeyboardEvent) => {
          if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          const before = mappedRows();
          if (!before) return;
          const oldIndex = before.main.indexOf(cell.parentElement!);
          const newIndex = oldIndex + (event.key === "ArrowUp" ? -1 : 1);
          const id = before.ids[oldIndex];
          if (!move(oldIndex, newIndex, true) || before.sort.length) return;
          void nextTick(() => {
            if (disposed) return;
            const after = mappedRows();
            decorate();
            const position = after?.ids.indexOf(id) ?? -1;
            if (position < 0) return;
            focusRow(after!.main[position]);
            if (position === newIndex) announceMove(position, after!.rows.length);
            else if (live) live.textContent = "Row order unchanged.";
          });
        };
        cell.appendChild(button);
        button.addEventListener("click", stopClick);
        button.addEventListener("dblclick", stopClick);
        button.addEventListener("keydown", keydown);
        handle = { cell, button, children, removeListeners: () => {
          stopContent();
          button.removeEventListener("click", stopClick);
          button.removeEventListener("dblclick", stopClick);
          button.removeEventListener("keydown", keydown);
        } };
        handles.push(handle);
      }
      handle.button.disabled = !canPick(current.rows, index);
    });
    restoreFocus(current);
  }

  function bind () {
    if (disposed || !mounted) return;
    bindEvents(tableRef.value?.$el || null);
    const target = findBody();
    if (body !== target) {
      retryDriver = true;
      cancel();
      destroyDriver();
      clearDecoration();
      releaseBody();
      body = target;
    }
    if (body && rowOwners.has(body) && rowOwners.get(body) !== ownership) {
      ownershipError ||= new Error("Row dragging already has a controller for this table body. Detach it before refreshing another controller.");
      publishError();
      return;
    }
    if (body) rowOwners.set(body, ownership);
    ownershipError = null;
    publishError();
    if (!mappedRows()) {
      cancel();
      destroyDriver();
      if (!context()) clearHandles();
      return;
    }
    stalePick = false;
    decorate();
    settleAwaitedMove();
    if (driver) { ready.value = true; return; }
    if (!constructor) {
      if (!pending && retryDriver) {
        retryDriver = false;
        // @ts-ignore
        pending = import("sortablejs").then(module => {
          constructor = (module.default || module) as DriverConstructor;
          driverError = null;
          publishError();
          if (!disposed) schedule();
        }).catch(() => {
          if (!disposed) {
            driverError = new Error("Row dragging requires the optional peer sortablejs. Install sortablejs to enable pointer dragging.");
            publishError();
          }
        }).finally(() => { pending = undefined; });
      }
      return;
    }
    const epoch = ++generation;
    const valid = () => !disposed && epoch === generation;
    const ownerDocument = body!.ownerDocument;
    driverLifecycle = { document: ownerDocument, stop: onDriverDestroy(ownerDocument, requested => {
      if (transaction && transaction.driver !== requested) cancel();
    }) };
    driver = new constructor(body!, {
      sort: false,
      draggable: ">tr[item-index]",
      handle: ".vuetable-drag-handle",
      delay: 150,
      delayOnTouchOnly: true,
      touchStartThreshold: 4,
      fallbackTolerance: 4,
      preventOnFilter: false,
      filter: (event, item) => {
        const current = mappedRows();
        const handle = event.target instanceof Element ? event.target.closest(".vuetable-drag-handle") : null;
        const rejected = !valid() || !current || handle?.parentElement?.parentElement !== item || !canPick(current.rows, current.main.indexOf(item));
        if (!rejected) {
          captureDragSource(driver!, item, event);
          observeGesture();
        }
        return rejected;
      },
      onChoose: ({ item, originalEvent }) => {
        if (!valid() || stalePick) return;
        const current = mappedRows();
        if (!current || !canPick(current.rows, current.main.indexOf(item))) return;
        if (!stopGestureObservation) observeGesture();
        const bounds = item.getBoundingClientRect();
        const source = { top: bounds.top, bottom: bounds.bottom, pointerY: bounds.top };
        const geometry = Array.from(body!.children).filter(node => node.tagName === "TR").map(node => {
          const bounds = node.getBoundingClientRect();
          return { node, height: bounds.bottom - bounds.top };
        });
        transaction = { driver: driver!, body: body!, nodes: Array.from(body!.childNodes), renderRevision, main: current.main, rows: current.rows.slice(), ids: current.ids, sort: current.sort, item,
          gesture: trackInsertion(item, (point, target) => transaction ? insertionCandidate(transaction.body, transaction.main, item, "row", point, target, source) : null, cancel,
            { initialEvent: originalEvent, start: point => { source.pointerY = point?.y ?? source.top; }, valid: () => geometry.every(({ node, height }) => {
              const bounds = node.getBoundingClientRect();
              return node.isConnected && node.parentElement === body && bounds.bottom - bounds.top === height;
            }) }) };
        chooseDragSource(driver!);
      },
      onStart: ({ item }) => {
        if (!valid() || transaction?.item !== item) { cancel(); return; }
        eventRoot?.dispatchEvent(new CustomEvent("vuetable-dnd-start", { detail: { kind: "row" } }));
        if (!transaction || !valid()) return;
        transaction.gesture.start();
      },
      onEnd: ({ item, originalEvent }) => {
        if (!valid() || !transaction) return;
        const previous = transaction;
        try {
          releaseDragSource(previous.driver);
          const oldIndex = previous.main.indexOf(item);
          const newIndex = previous.gesture.finish(originalEvent);
          const matches = (current: ReturnType<typeof context>) => current && valid() && body === previous.body && body === findBody() &&
            current.sort.length === previous.sort.length && current.sort.every((value, index) => value === previous.sort[index]) &&
            current.rows.length === previous.rows.length && current.rows.every((row, index) => row === previous.rows[index] && current.ids[index] === previous.ids[index]);
          const accepted = item === previous.item && matches(context()) && sameItems(Array.from(previous.body.childNodes), previous.nodes);
          restore();
          const current = mappedRows();
          if (accepted && current && matches(current) && newIndex !== null) notify(current, oldIndex, newIndex);
        } catch (failure) {
          callbackError = failure instanceof Error ? failure : new Error(String(failure));
          publishError();
        } finally { if (transaction === previous) restore(); releaseDragSource(previous.driver); }
      },
      onUnchoose: () => {
        const previous = transaction;
        void nextTick(() => { if (valid() && previous && transaction === previous) cancel(); });
      }
    });
    ready.value = true;
  }

  function schedule () {
    if (disposed || !mounted || queued) return;
    queued = true;
    void nextTick(() => { queued = false; bind(); });
  }

  function refresh () {
    retryDriver = true;
    cancel();
    schedule();
  }

  function gestureState () {
    const table = tableRef.value;
    const props = table?.$props || table;
    const rows = props?.data;
    return [rows, table?.tableData, props?.apiMode, props?.dataManager, props?.trackBy, props?.sortOrder,
      table?.order, table?.currentPage, table?.visibleDetailRows, table?.bodyRevision, table?.loading, table?.isLoading,
      table?.bodySpansActive, table?.tableContext?.bodySpansActive, valueOf(options.sortedRowDrag),
      valueOf(options.disabled), valueOf(options.loading), Array.isArray(rows) ? rows.map((row, index) => options.canDrag?.(row, index)) : null];
  }

  function observeGesture () {
    stopGestureObservation?.();
    stalePick = false;
    const stop = watch(gestureState, () => {
      stop();
      stopGestureObservation = undefined;
      stalePick = true;
      retryDriver = true;
      cancel();
      ready.value = false;
      schedule();
    }, { deep: true, flush: "sync" });
    stopGestureObservation = stop;
  }

  watch(() => tableRef.value, () => {
    cancel();
    destroyDriver();
    clearDecoration();
    forgetFocus();
    awaitedMove = null;
    releaseBody();
    bindEvents(null);
    body = null;
    observeRender();
    schedule();
  }, { flush: "sync" });
  watch(() => !!available(), enabled => {
    retryDriver = true;
    cancel();
    if (!enabled) ready.value = false;
    schedule();
  }, { flush: "sync" });
  watch(() => {
    const table = tableRef.value;
    const props = table?.$props || table;
    const rows = props?.data;
    const trackBy = props?.trackBy || "id";
    return [table?.tableData, table?.currentPage, table?.bodyRevision, table ? sortSnapshot(table) : null,
      Array.isArray(rows) ? rows.map((row, index) => [row?.[trackBy], options.canDrag?.(row, index)]) : null];
  }, () => {
    retryDriver = true;
    schedule();
  });
  onMounted(() => { mounted = true; observeRender(); schedule(); });
  onBeforeUpdate(cancel);
  onUpdated(schedule);
  onBeforeUnmount(() => {
    disposed = true;
    stopRenderObservation?.();
    cancel();
    destroyDriver();
    clearDecoration();
    forgetFocus();
    awaitedMove = null;
    releaseBody();
    bindEvents(null);
    body = null;
  });
  return { cancel, refresh, move, ready: readonly(ready), error: readonly(error) };
}
