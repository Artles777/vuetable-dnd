import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, unref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vuetable, VuetableColumn } from "vuetable-next/vue3";
import { VuetableDraggable, useColumnDrag, useRowDrag } from "../src/dnd";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  destroy = vi.fn();

  constructor (public root: HTMLElement, public options: any) {
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });
afterEach(() => vi.restoreAllMocks());

type Integration = "wrapper" | "composable" | "declarative";
type Axis = "row" | "column";
const integrations: Integration[] = ["wrapper", "composable", "declarative"];
const records = (revision = 0) => [
  { id: 2, name: "Ada", score: 10 + revision },
  { id: 1, name: "Grace", score: 20 + revision },
  { id: 3, name: "Lin", score: 30 + revision },
  { id: 4, name: "Margaret", score: 40 + revision }
];
const definitions = ["__handle", "name", "score", "region"];
const overlays = ".vuetable-dnd-insertion-marker, .vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style], .vuetable-dnd-source";
const swapFirstRows = (order: number[]) => [order[1], order[0], ...order.slice(2)];
const swapBusinessColumns = (order: string[]) => [order[0], order[2], order[1], ...order.slice(3)];

async function fixture (integration: Integration, initiallyLoading = false) {
  const rows = ref(records());
  const loading = ref(initiallyLoading);
  const fixed = ref(false);
  const sortOrder = ref<any[]>([]);
  const columnOrder = ref<string[]>([]);
  const reference = ref<any>(null);
  const rowUpdates = vi.fn();
  const columnUpdates = vi.fn((order: string[]) => { columnOrder.value = order; });
  const rowEvents = vi.fn((event: any) => {
    rows.value = event.rows;
    if (event.nextSortOrder) sortOrder.value = event.nextSortOrder;
  });
  const columnEvents = vi.fn((event: any) => {
    if (integration === "composable") columnOrder.value = event.order;
  });
  let rowController: ReturnType<typeof useRowDrag>;
  let columnController: ReturnType<typeof useColumnDrag>;
  const wrapper = mount(defineComponent({ setup () {
    const table = computed(() => integration === "composable" ? reference.value : reference.value?.table);
    if (integration === "composable") {
      rowController = useRowDrag(table, { loading, sortedRowDrag: "manual-on-drop", onReorder: rowEvents });
      columnController = useColumnDrag(table, { loading, onReorder: columnEvents });
    }
    return () => h(integration === "composable" ? Vuetable : VuetableDraggable, {
      ref: reference,
      ...integration === "composable" ? { apiMode: false, data: rows.value } : { rows: rows.value, loading: loading.value, columnDrag: true, sortedRowDrag: "manual-on-drop" },
      ...integration === "declarative" ? {} : { fields: definitions },
      sortOrder: sortOrder.value,
      columnOrder: columnOrder.value,
      tableHeight: fixed.value ? "180px" : null,
      onReorder: rowEvents,
      "onUpdate:rows": rowUpdates,
      onColumnReorder: columnEvents,
      "onUpdate:columnOrder": columnUpdates
    }, integration === "declarative" ? { default: () => definitions.map(field => h(VuetableColumn, { key: field, field, sortable: field === "name" })) } : undefined);
  } }), { attachTo: document.body });
  await flushPromises();
  const table = () => integration === "composable" ? reference.value : reference.value.table;
  const controller = (axis: Axis) => integration === "composable" ? axis === "row" ? rowController! : columnController! : axis === "row" ? reference.value : reference.value.columns;
  const root = (axis: Axis) => wrapper.find(axis === "row" ? "tbody" : fixed.value ? ".vuetable-head-wrapper thead tr:last-child" : ".vuetable-body-wrapper thead tr:last-child").element as HTMLElement;
  const handles = (axis: Axis) => Array.from(root(axis).querySelectorAll<HTMLButtonElement>(axis === "row" ? ".vuetable-drag-handle" : ".vuetable-column-drag-handle"));
  const events = (axis: Axis) => axis === "row" ? rowEvents : columnEvents;
  const orders = () => ({ rows: rows.value.map(row => row.id), columns: table().tableFields.map((field: any) => field.name) });

  function gesture (axis: Axis) {
    const target = root(axis);
    const cells = Array.from(target.children).filter(cell => cell.matches(axis === "row" ? "tr[item-index]" : "th:not(.vuetable-th-gutter)")) as HTMLElement[];
    const bounds = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON () {} }) as DOMRect;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(bounds(0, 0, 400, axis === "row" ? 160 : 40));
    wrapper.findAll(".vuetable-body-wrapper, .vuetable-head-wrapper").forEach(element => vi.spyOn(element.element, "getBoundingClientRect").mockReturnValue(bounds(0, 0, 400, 200)));
    cells.forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(axis === "row" ? bounds(0, index * 40, 400, 40) : bounds(index * 100, 0, 100, 40)));
    const driver = drivers.instances.findLast(candidate => candidate.root === target && !candidate.destroy.mock.calls.length);
    expect(driver).toBeDefined();
    const item = cells[axis === "row" ? 0 : 1];
    const original = Array.from(target.childNodes);
    const point = axis === "row" ? { clientX: 50, clientY: 10 } : { clientX: 110, clientY: 20 };
    driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", point) });
    driver.options.onStart({ item });
    const destination = cells[axis === "row" ? 1 : 2];
    const endPoint = axis === "row" ? { clientX: 50, clientY: 50 } : { clientX: 225, clientY: 20 };
    destination.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, ...endPoint }));
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")?.style.display).toBe("block");
    expect(Array.from(target.childNodes)).toEqual(original);
    const release = () => {
      destination.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, ...endPoint }));
      driver.options.onEnd({ item });
    };
    return { driver, release };
  }
  return { wrapper, rows, loading, fixed, sortOrder, columnOrder, controller, root, handles, events, orders, gesture, rowUpdates, columnUpdates };
}

describe("Application loading lifecycle regression stress", () => {
  it.each(integrations)("%s starts paused and enables both axes when loading ends", async integration => {
    const state = await fixture(integration, true);
    const before = state.orders();
    for (const axis of ["row", "column"] as const) {
      expect(unref(state.controller(axis).ready)).toBe(false);
      expect(state.controller(axis).move(axis === "row" ? 0 : 1, axis === "row" ? 1 : 2)).toBe(false);
      state.handles(axis).forEach(handle => expect(handle.disabled).toBe(true));
      expect(state.events(axis)).not.toHaveBeenCalled();
    }
    expect(state.orders()).toEqual(before);
    state.loading.value = false;
    await flushPromises();
    for (const axis of ["row", "column"] as const) {
      expect(unref(state.controller(axis).ready)).toBe(true);
      expect(state.handles(axis)).toHaveLength(axis === "row" ? 4 : 3);
      state.handles(axis).forEach(handle => expect(handle.disabled).toBe(false));
    }
  });

  it.each(integrations)("%s cancels, blocks stale input and recovers exactly once over bounded loading cycles", async integration => {
    const state = await fixture(integration);
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const windowAdded = vi.spyOn(window, "addEventListener");
    const windowRemoved = vi.spyOn(window, "removeEventListener");
    let expectedRows = [2, 1, 3, 4];
    let expectedColumns = ["vuetable-field-handle", "name", "score", "region"];
    const counts = { row: 0, column: 0 };
    const assertOrders = () => expect(state.orders()).toEqual({ rows: expectedRows, columns: expectedColumns });
    const assertClean = () => expect(document.querySelector(overlays)).toBeNull();
    for (let cycle = 0; cycle < 3; cycle++) {
      state.fixed.value = cycle % 2 === 1;
      await flushPromises();
      expect(state.wrapper.find(".vuetable-head-wrapper").exists()).toBe(state.fixed.value);
      for (const axis of ["row", "column"] as const) {
        state.sortOrder.value = [{ field: "name", direction: "asc" }];
        await flushPromises();
        const rowSnapshot = JSON.stringify(state.rows.value);
        const sortSnapshot = JSON.stringify(state.sortOrder.value);
        const previousHandles = state.handles(axis);
        const drag = state.gesture(axis);
        expect(state.events(axis)).toHaveBeenCalledTimes(counts[axis]);
        state.loading.value = true;
        if (integration === "composable") expect(drag.driver.destroy).toHaveBeenCalledTimes(1);
        await flushPromises();
        expect(drag.driver.destroy).toHaveBeenCalledTimes(1);
        assertClean();
        for (const blocked of ["row", "column"] as const) {
          expect(unref(state.controller(blocked).ready)).toBe(false);
          expect(state.controller(blocked).move(blocked === "row" ? 0 : 1, blocked === "row" ? 1 : 2)).toBe(false);
          state.handles(blocked).forEach(handle => {
            expect(handle.disabled).toBe(true);
            handle.dispatchEvent(new KeyboardEvent("keydown", { key: blocked === "row" ? "ArrowDown" : "ArrowRight", altKey: true, bubbles: true }));
          });
        }
        previousHandles.forEach(handle => handle.dispatchEvent(new KeyboardEvent("keydown", { key: axis === "row" ? "ArrowDown" : "ArrowRight", altKey: true, bubbles: true })));
        drag.release();
        drag.driver.options.onChoose({ item: state.root(axis).children[axis === "row" ? 0 : 1] });
        expect(JSON.stringify(state.rows.value)).toBe(rowSnapshot);
        expect(JSON.stringify(state.sortOrder.value)).toBe(sortSnapshot);
        assertOrders();
        state.rows.value = records(cycle + 1);
        expectedRows = [2, 1, 3, 4];
        const replacement = state.rows.value;
        const replacementSnapshot = JSON.stringify(replacement);
        state.fixed.value = !state.fixed.value;
        await flushPromises();
        drag.release();
        state.loading.value = false;
        await flushPromises();
        drag.release();
        expect(state.rows.value).toBe(replacement);
        expect(JSON.stringify(replacement)).toBe(replacementSnapshot);
        expect(JSON.stringify(state.sortOrder.value)).toBe(sortSnapshot);
        assertOrders();
        for (const recovered of ["row", "column"] as const) {
          expect(unref(state.controller(recovered).ready)).toBe(true);
          expect(state.handles(recovered)).toHaveLength(recovered === "row" ? 4 : 3);
          state.handles(recovered).forEach(handle => expect(handle.disabled).toBe(false));
          expect(state.events(recovered)).toHaveBeenCalledTimes(counts[recovered]);
          for (const input of ["imperative", "keyboard", "pointer"]) {
            if (input === "imperative") expect(state.controller(recovered).move(recovered === "row" ? 0 : 1, recovered === "row" ? 1 : 2)).toBe(true);
            else if (input === "keyboard") state.handles(recovered)[0].dispatchEvent(new KeyboardEvent("keydown", { key: recovered === "row" ? "ArrowDown" : "ArrowRight", altKey: true, bubbles: true }));
            else state.gesture(recovered).release();
            counts[recovered]++;
            if (recovered === "row") expectedRows = swapFirstRows(expectedRows);
            else expectedColumns = swapBusinessColumns(expectedColumns);
            await flushPromises();
            expect(state.events(recovered), `${integration}/${cycle}/${axis}/${recovered}/${input}`).toHaveBeenCalledTimes(counts[recovered]);
            assertOrders();
            assertClean();
          }
        }
        expect(state.sortOrder.value).toEqual([]);
      }
    }
    expect(state.rowUpdates).toHaveBeenCalledTimes(integration === "composable" ? 0 : counts.row - 6);
    expect(state.columnUpdates).toHaveBeenCalledTimes(integration === "composable" ? 0 : counts.column);
    const retainedController = state.controller("row");
    state.wrapper.unmount();
    await flushPromises();
    expect(retainedController.move(0, 1)).toBe(false);
    assertClean();
    const capture = (options: any) => typeof options === "boolean" ? options : !!options?.capture;
    const gestureEvents = ["mousemove", "pointermove", "touchmove", "dragover", "mouseup", "pointerup", "touchend", "drop", "touchcancel", "keydown"];
    for (const [name, listener, options] of added.mock.calls.filter(call => capture(call[2]) && gestureEvents.includes(call[0]))) {
      expect(removed.mock.calls.filter(call => call[0] === name && call[1] === listener && capture(call[2]))).toHaveLength(
        added.mock.calls.filter(call => call[0] === name && call[1] === listener && capture(call[2])).length
      );
      expect(capture(options)).toBe(true);
    }
    for (const [name, listener] of windowAdded.mock.calls.filter(call => ["blur", "resize"].includes(call[0]))) {
      expect(windowRemoved.mock.calls.filter(call => call[0] === name && call[1] === listener)).toHaveLength(
        windowAdded.mock.calls.filter(call => call[0] === name && call[1] === listener).length
      );
    }
  });
});
