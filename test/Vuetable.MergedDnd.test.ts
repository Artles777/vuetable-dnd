import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { VuetableDraggable, useColumnDrag, useRowDrag } from "../src/dnd";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  options: any;

  destroy = vi.fn();

  constructor (root: HTMLElement, options: any) {
    this.options = options;
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });

async function fixture (axis: "row" | "column", bridge: "instance" | "context" | "absent", initial = false) {
  const active = ref(initial);
  const table = ref<any>(null);
  const bridged = computed(() => table.value && new Proxy(table.value, { get (target, key) {
    if (bridge === "absent" && (key === "bodySpansActive" || key === "tableContext")) return undefined;
    if (bridge === "instance" && key === "bodySpansActive") return active.value;
    if (bridge === "context" && key === "tableContext") return new Proxy(target.tableContext, { get (context, property) {
      return property === "bodySpansActive" ? active.value : Reflect.get(context, property);
    } });
    return Reflect.get(target, key);
  } }));
  const onReorder = vi.fn();
  let controller: ReturnType<typeof useRowDrag>;
  const wrapper = mount(defineComponent({ setup () {
    controller = axis === "row" ? useRowDrag(bridged, { onReorder }) : useColumnDrag(bridged, { onReorder });
    const rows = [{ id: 1, name: "Ada" }, { id: 2, name: "Grace" }, { id: 3, name: "Lin" }];
    return () => h(Vuetable, { ref: table, apiMode: false, data: rows, fields: ["__handle", "name", "id"], columnOrder: [] });
  } }), { attachTo: document.body });
  await flushPromises();
  const root = wrapper.find(axis === "row" ? "tbody" : "thead tr").element as HTMLElement;
  const cells = () => Array.from(root.querySelectorAll(axis === "row" ? ":scope > tr[item-index]" : ":scope > th")) as HTMLElement[];
  const button = () => wrapper.find(axis === "row" ? ".vuetable-drag-handle" : ".vuetable-column-drag-handle");
  return { wrapper, table, active, onReorder, controller: controller!, root, cells, button, driver: () => drivers.instances.at(-1), axis };
}

function choose (state: Pick<Awaited<ReturnType<typeof fixture>>, "axis" | "root" | "cells" | "driver">) {
  const row = state.axis === "row";
  vi.spyOn(state.root, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300, top: 0, bottom: row ? 120 : 40 } as DOMRect);
  state.cells().forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ left: row ? 0 : index * 100,
    right: row ? 300 : (index + 1) * 100, top: row ? index * 40 : 0, bottom: row ? (index + 1) * 40 : 40, width: row ? 300 : 100, height: 40 } as DOMRect));
  const item = row ? state.cells()[0] : state.cells()[1];
  const driver = state.driver();
  driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: row ? 100 : 150, clientY: 10 }) });
  driver.options.onStart({ item });
  const point = { bubbles: true, clientX: row ? 100 : 290, clientY: row ? 110 : 20 };
  state.cells()[2].dispatchEvent(new MouseEvent("mousemove", point));
  state.cells()[2].dispatchEvent(new MouseEvent("mouseup", point));
  return { driver, item };
}

describe.each(["row", "column"] as const)("merged body %s drag bridge", axis => {
  it("supports older table adapters without either optional span bridge", async () => {
    const state = await fixture(axis, "absent");
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(axis === "row" ? 0 : 1, 2)).toBe(true);
    expect(state.controller.error.value).toBeNull();
  });

  it.each(["instance", "context"] as const)("blocks initialization and imperative moves through the %s flag, then resumes", async bridge => {
    const state = await fixture(axis, bridge, true);
    expect(state.controller.ready.value).toBe(false);
    expect(drivers.instances).toHaveLength(0);
    expect(state.controller.move(axis === "row" ? 0 : 1, 2)).toBe(false);
    expect(state.button().exists()).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
    state.active.value = false;
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(axis === "row" ? 0 : 1, 2)).toBe(true);
  });

  it.each(["instance", "context"] as const)("synchronously cancels an active %s gesture and rejects stale end callbacks", async bridge => {
    const state = await fixture(axis, bridge);
    const { driver, item } = choose(state);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).not.toBeNull();
    state.active.value = true;
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    driver.options.onEnd({ item });
    expect(state.controller.move(axis === "row" ? 0 : 1, 2)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
    state.active.value = false;
    await flushPromises();
    const resumed = choose(state);
    resumed.driver.options.onEnd({ item: resumed.item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it.each(["instance", "context"] as const)("blocks pointer pickup and keyboard immediately when %s becomes active", async bridge => {
    const state = await fixture(axis, bridge);
    const button = state.button().element;
    const driver = state.driver();
    const item = axis === "row" ? state.cells()[0] : state.cells()[1];
    state.active.value = true;
    expect(driver.options.filter({ target: button }, item)).toBe(true);
    driver.options.onChoose({ item });
    driver.options.onStart({ item });
    button.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: axis === "row" ? "ArrowDown" : "ArrowRight" }));
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    await flushPromises();
    expect(state.button().exists()).toBe(false);
  });
});

describe.each(["rowspan", "colspan"] as const)("real %s bridge integration", extent => {
  it.each(["row", "column"] as const)("disables both wrapper controllers and cancels an active %s gesture without touching sort", async axis => {
    const active = ref(false);
    const sortOrder = ref([{ field: "name", direction: "desc" }]);
    const rows = [{ id: 1, name: "Lin" }, { id: 2, name: "Grace" }, { id: 3, name: "Ada" }];
    const onReorder = vi.fn();
    const onColumnReorder = vi.fn();
    const cellSpan = ({ rowIndex, field }: any) => active.value && rowIndex === 0 && field.name === "name" ? { [extent]: 2 } : null;
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows, fields: ["__handle", "name", "id"],
      columnOrder: [], sortOrder: sortOrder.value, sortedRowDrag: "manual-on-drop", columnDrag: true, cellSpan, onReorder, onColumnReorder }) }), { attachTo: document.body });
    await flushPromises();
    const table = wrapper.findComponent(Vuetable).vm as any;
    const draggable = wrapper.findComponent(VuetableDraggable).vm as any;
    expect(table.bodySpansActive).toBe(false);
    expect(table.tableContext.bodySpansActive).toBe(false);
    expect(draggable.ready).toBe(true);
    expect(draggable.columns.ready.value).toBe(true);
    const root = wrapper.find(axis === "row" ? "tbody" : "thead tr").element as HTMLElement;
    const state = { axis, root, cells: () => Array.from(root.children) as HTMLElement[],
      driver: () => drivers.instances.filter(driver => driver.options.handle === (axis === "row" ? ".vuetable-drag-handle" : ".vuetable-column-drag-handle")).at(-1) };
    const { driver, item } = choose(state);
    const originalSort = JSON.stringify(sortOrder.value);
    active.value = true;
    expect(table.bodySpansActive).toBe(true);
    expect(table.tableContext.bodySpansActive).toBe(true);
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    expect(draggable.move(0, 2)).toBe(false);
    expect(draggable.columns.move(1, 2)).toBe(false);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(wrapper.find(`tbody td[${extent}="2"]`).exists()).toBe(true);
    expect(wrapper.find(".vuetable-drag-handle").exists()).toBe(false);
    expect(wrapper.find(".vuetable-column-drag-handle").exists()).toBe(false);
    expect(onReorder).not.toHaveBeenCalled();
    expect(onColumnReorder).not.toHaveBeenCalled();
    expect(JSON.stringify(sortOrder.value)).toBe(originalSort);
    active.value = false;
    await flushPromises();
    expect(table.bodySpansActive).toBe(false);
    expect(draggable.ready).toBe(true);
    expect(draggable.columns.ready.value).toBe(true);
    expect(draggable.move(0, 2)).toBe(true);
    expect(draggable.columns.move(1, 2)).toBe(true);
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder.mock.calls[0][0].nextSortOrder).toEqual([]);
    expect(onColumnReorder).toHaveBeenCalledTimes(1);
  });
});
