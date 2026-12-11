import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, onUpdated, ref, toRaw } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { VuetableDraggable, useRowDrag } from "../src/dnd";
import type { RowDragOptions, RowDragReorderEvent } from "../src/dnd/types";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  options: any;

  destroy = vi.fn();

  constructor (_body: HTMLElement, options: any) {
    this.options = options;
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });

const records = () => [{ id: 2, name: "Ada", score: 1 }, { id: 1, name: "Grace", score: 1 }, { id: 3, name: "Lin", score: 2 }];
type Row = ReturnType<typeof records>[number];
const mainRows = (body: Element) => Array.from(body.querySelectorAll(":scope > tr[item-index]")) as HTMLElement[];

async function fixture (extra: Record<string, any> = {}, options: Partial<RowDragOptions<Row>> = {}) {
  const rows = ref(records());
  const sortOrder = ref([{ field: "name", direction: "asc" }]);
  const mode = ref<"block" | "manual-on-drop">("manual-on-drop");
  const props = ref(extra);
  const loading = ref(false);
  const table = ref<any>(null);
  const onReorder = vi.fn<(event: RowDragReorderEvent<Row>) => void>();
  let controller: ReturnType<typeof useRowDrag<Row>>;
  const wrapper = mount(defineComponent({ setup () {
    controller = useRowDrag(table, { onReorder, loading, sortedRowDrag: () => mode.value, ...options });
    return () => h(Vuetable, { ref: table, fields: ["__handle", "__checkbox", { name: "name", sortField: "name" }, "score"],
      apiMode: false, data: rows.value, sortOrder: sortOrder.value, ...props.value });
  } }), { attachTo: document.body });
  await flushPromises();
  const body = wrapper.find("tbody").element as HTMLElement;
  const accept = () => onReorder.mockImplementation(event => {
    rows.value = event.rows;
    if (event.nextSortOrder) sortOrder.value = event.nextSortOrder;
  });
  return { wrapper, rows, sortOrder, mode, props, loading, table, onReorder, controller: controller!, body, accept, driver: () => drivers.instances.at(-1) };
}

function choose (state: Awaited<ReturnType<typeof fixture>>, index = 0) {
  vi.spyOn(state.body, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300, top: 0, bottom: 120 } as DOMRect);
  mainRows(state.body).forEach((row, position) => vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300, top: position * 40, bottom: (position + 1) * 40 } as DOMRect));
  const item = mainRows(state.body)[index];
  const driver = state.driver();
  driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: 100, clientY: index * 40 + 10 }) });
  driver.options.onStart({ item });
  return { item, driver };
}

function release (state: Awaited<ReturnType<typeof fixture>>, type = "mouseup", index = 2, after = true) {
  const point = { bubbles: true, clientX: 100, clientY: index * 40 + (after ? 30 : 10) };
  mainRows(state.body)[index].dispatchEvent(new MouseEvent(type === "drop" ? "dragover" : "mousemove", point));
  mainRows(state.body)[index].dispatchEvent(new MouseEvent(type, point));
}

describe("sorted row proposals", () => {
  it("keeps sorting blocked by default and switches the reactive opt-in without mutating rows", async () => {
    const state = await fixture({}, { sortedRowDrag: undefined });
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.wrapper.find(".vuetable-drag-handle").exists()).toBe(false);
    const reactive = await fixture();
    reactive.mode.value = "block";
    await flushPromises();
    expect(reactive.controller.move(0, 2)).toBe(false);
    reactive.mode.value = "manual-on-drop";
    await flushPromises();
    expect(reactive.controller.move(0, 2)).toBe(true);
    expect(reactive.rows.value.map(row => row.id)).toEqual([2, 1, 3]);
  });

  it.each([
    [{ field: "name", direction: "asc" }],
    [{ field: "name", direction: "desc" }],
    [{ field: "score", direction: "asc" }, { field: "name", direction: "desc" }]
  ])("clones the displayed sequence for %j, including equal-valued rows", async (...order) => {
    const state = await fixture({ sortOrder: order });
    const source = state.rows.value.slice();
    const descriptors = JSON.stringify(state.table.value.order);
    expect(state.controller.move(0, 2)).toBe(true);
    const proposal = state.onReorder.mock.calls[0][0];
    expect(proposal).toEqual({ rows: [source[1], source[2], source[0]], row: source[0], id: 2, oldIndex: 0, newIndex: 2, nextSortOrder: [] });
    expect(proposal.rows).not.toBe(state.rows.value);
    expect(proposal.rows.every(row => source.includes(row))).toBe(true);
    expect(state.rows.value).toEqual(source);
    expect(JSON.stringify(state.table.value.order)).toBe(descriptors);
  });

  it("requires exact source/display references and order even when sorting is opted in", async () => {
    const state = await fixture();
    state.table.value.tableData = state.rows.value.map(row => ({ ...row }));
    expect(state.controller.move(0, 2)).toBe(false);
    state.table.value.tableData = state.rows.value.slice().reverse();
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.sortOrder.value).not.toEqual([]);
  });

  it.each(["apiMode", "dataManager", "loading", "ids", "predicate"])("does not relax the %s safety gate", async gate => {
    const state = await fixture({}, gate === "predicate" ? { canDrag: () => false } : {});
    if (gate === "ids") state.rows.value[1].id = 2;
    else if (gate === "loading") state.loading.value = true;
    else if (gate === "dataManager") state.props.value.dataManager = () => state.rows.value;
    else if (gate === "apiMode") state.props.value.apiMode = true;
    await flushPromises();
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["mouseup", "drop"])("keeps source, sort and DOM untouched until %s, then accepts both values", async type => {
    const state = await fixture();
    state.accept();
    expect(state.controller.ready.value).toBe(true);
    const original = Array.from(state.body.childNodes);
    const source = state.rows.value.slice();
    const descriptors = JSON.stringify(state.sortOrder.value);
    const { item, driver } = choose(state);
    release(state, type);
    expect(Array.from(state.body.childNodes)).toEqual(original);
    expect(state.rows.value).toEqual(source);
    expect(JSON.stringify(state.sortOrder.value)).toBe(descriptors);
    expect(state.onReorder).not.toHaveBeenCalled();
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([1, 3, 2]);
    expect(state.table.value.order).toEqual([]);
    expect(state.controller.error.value).toBeNull();
    expect(state.wrapper.find("[aria-live]").text()).toContain("Row moved to position 3");
  });

  it("preserves keyed selection and detail rows on accepted keyboard transition", async () => {
    const state = await fixture({ detailRowComponent: { template: "<div>Detail</div>" } });
    state.accept();
    state.table.value.selectId(2);
    state.table.value.showDetailRow(2);
    await flushPromises();
    const button = state.wrapper.find(".vuetable-drag-handle");
    await button.trigger("keydown", { altKey: true, key: "ArrowDown" });
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([1, 2, 3]);
    expect(state.table.value.order).toEqual([]);
    expect(state.table.value.isSelectedRow(2)).toBe(true);
    expect(state.table.value.isVisibleDetailRow(2)).toBe(true);
    expect(document.activeElement).toBe(mainRows(state.body)[1].querySelector("button"));
    expect(state.wrapper.find("[aria-live]").text()).toContain("Row moved to position 2");
  });

  it.each(["reject", "rows-only", "sort-only", "wrong-rows", "throw"])("verifies settled owner state before announcing %s", async action => {
    const state = await fixture();
    const source = state.rows.value.slice();
    const descriptors = JSON.stringify(state.sortOrder.value);
    state.onReorder.mockImplementation(event => {
      if (action === "throw") throw new Error("owner refused");
      if (action === "rows-only") state.rows.value = event.rows;
      if (action === "sort-only" || action === "wrong-rows") state.sortOrder.value = [];
      if (action === "wrong-rows") state.rows.value = event.rows.slice().reverse();
    });
    const { item, driver } = choose(state);
    release(state);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.wrapper.find("[aria-live]").text()).not.toContain("Row moved");
    if (action === "reject" || action === "throw") {
      expect(state.rows.value).toEqual(source);
      expect(JSON.stringify(state.sortOrder.value)).toBe(descriptors);
    } else {
      expect(state.controller.error.value?.message).toMatch(/together|atomic/i);
      if (action === "rows-only") expect(state.rows.value.map(row => row.id)).toEqual([1, 3, 2]);
      if (action === "sort-only") expect(state.rows.value).toEqual(source);
    }
    if (action === "throw") expect(state.controller.error.value?.message).toContain("owner refused");
  });

  it.each(["noop", "escape", "cancel", "stale-data", "sort-direction", "sort-field", "sort-add", "mode", "unmount"])("never emits or clears sorting after %s", async action => {
    const state = await fixture();
    expect(state.controller.ready.value).toBe(true);
    const { item, driver } = choose(state);
    release(state, "mouseup", action === "noop" ? 0 : 2, action !== "noop");
    if (action === "escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    if (action === "cancel") state.controller.cancel();
    if (action === "stale-data") {
      state.rows.value = state.rows.value.map(row => ({ ...row }));
      await nextTick();
    }
    if (action === "sort-direction") state.sortOrder.value[0].direction = "desc";
    if (action === "sort-field") state.table.value.order[0].sortField = "score";
    if (action === "sort-add") state.sortOrder.value.push({ field: "score", direction: "desc" });
    if (action === "mode") state.mode.value = "block";
    if (action === "unmount") state.wrapper.unmount();
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.sortOrder.value.length).toBeGreaterThan(0);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
  });

  it("retains the unsorted event shape", async () => {
    const state = await fixture({ sortOrder: [] });
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder.mock.calls[0][0]).not.toHaveProperty("nextSortOrder");
  });

  it("compares the gesture snapshot even when raw descriptor mutations bypass Vue watchers", async () => {
    const state = await fixture();
    const { item, driver } = choose(state);
    toRaw(state.table.value.order[0]).direction = "desc";
    expect(driver.destroy).not.toHaveBeenCalled();
    release(state, "drop");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.sortOrder.value[0].direction).toBe("desc");
  });

  it("does not mistake owner-replaced proposal references for acceptance of the original sequence", async () => {
    const state = await fixture();
    state.onReorder.mockImplementation(event => {
      event.rows.splice(0, event.rows.length, ...event.rows.map(row => ({ ...row })));
      state.rows.value = event.rows;
      state.sortOrder.value = [];
    });
    expect(state.controller.move(0, 2)).toBe(true);
    await flushPromises();
    expect(state.wrapper.find("[aria-live]").text()).not.toContain("Row moved");
    expect(state.controller.error.value?.message).toMatch(/together|atomic/i);
  });

  it("supports a ref-valued mode and upward moves with frozen input without source mutation", async () => {
    const mode = ref<"block" | "manual-on-drop">("manual-on-drop");
    const state = await fixture({}, { sortedRowDrag: mode });
    state.rows.value = Object.freeze(records().map(row => Object.freeze(row))) as any;
    state.sortOrder.value = Object.freeze([Object.freeze({ field: "name", direction: "desc" })]) as any;
    await flushPromises();
    state.accept();
    const source = state.rows.value;
    expect(state.controller.move(2, 0)).toBe(true);
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([3, 2, 1]);
    expect(source.map(row => row.id)).toEqual([2, 1, 3]);
    expect(state.sortOrder.value).toEqual([]);
    expect(state.controller.error.value).toBeNull();
  });

  it("does not misdiagnose a complete owner update as partial when the owner also starts loading", async () => {
    const state = await fixture();
    state.onReorder.mockImplementation(event => {
      state.rows.value = event.rows;
      state.sortOrder.value = event.nextSortOrder!;
      state.loading.value = true;
    });
    expect(state.controller.move(0, 2)).toBe(true);
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([1, 3, 2]);
    expect(state.sortOrder.value).toEqual([]);
    expect(state.controller.error.value).toBeNull();
    expect(state.wrapper.find(".vuetable-drag-handle").exists()).toBe(false);
  });
});

describe("sorted draggable wrapper ownership", () => {
  it("DND02 removes only its parent update subscription on detach", async () => {
    const attached = ref(true);
    const rows = records();
    const fields = ["__handle", "name"];
    const sortOrder = [{ field: "name", direction: "asc" }];
    const updated = vi.fn();
    const host = mount(defineComponent({ setup () {
      onUpdated(updated);
      return () => h("div", [attached.value
        ? h(VuetableDraggable, { rows, fields, sortOrder, sortedRowDrag: "manual-on-drop", onReorder: vi.fn() }) : null]);
    } }));
    await flushPromises();
    const parent = (host.vm as any).$;
    expect(parent.u).toHaveLength(2);
    attached.value = false;
    await flushPromises();
    expect(parent.u).toHaveLength(1);
    expect(updated).toHaveBeenCalledTimes(1);
    attached.value = true;
    await flushPromises();
    expect(parent.u).toHaveLength(2);
    expect(updated).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("DND02 reacts to handler-only update initially listening=%s", async initial => {
    const rows = records();
    const fields = ["__handle", "name"];
    const sortOrder = [{ field: "name", direction: "asc" }];
    const onReorder = vi.fn();
    const enabled = ref(initial);
    const host = mount(defineComponent({ setup: () => () => h(VuetableDraggable, {
      rows, fields, sortOrder, sortedRowDrag: "manual-on-drop", onReorder: enabled.value ? onReorder : undefined
    }) }), { attachTo: document.body });
    await flushPromises();
    const vm = host.findComponent(VuetableDraggable).vm as any;
    expect(vm.ready).toBe(initial);
    enabled.value = !initial;
    await flushPromises();
    expect({ ready: vm.ready, error: !!vm.error, move: vm.move(0, 1), calls: onReorder.mock.calls.length })
      .toEqual({ ready: !initial, error: initial, move: !initial, calls: initial ? 0 : 1 });
  });

  it.each(["accept", "reject", "cancel", "throw"])("consumes a Vue 3 once reorder listener after %s", async action => {
    const rows = ref(records());
    const sortOrder = ref<{ field: string; direction: string }[]>([{ field: "name", direction: "asc" }]);
    const errorHandler = vi.fn();
    const onReorderOnce = vi.fn((event: RowDragReorderEvent<Row>) => {
      if (action === "throw") throw new Error("owner rejected proposal");
      if (action === "cancel") (draggable.vm as any).cancel();
      if (action !== "accept") return;
      rows.value = event.rows;
      sortOrder.value = event.nextSortOrder!;
    });
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: rows.value, sortOrder: sortOrder.value,
      fields: ["__handle", "name"], sortedRowDrag: "manual-on-drop", onReorderOnce }) }), { global: { config: { errorHandler } } });
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect((draggable.vm as any).error).toBeNull();
    expect((draggable.vm as any).move(0, 0)).toBe(false);
    (draggable.vm as any).cancel();
    expect(onReorderOnce).not.toHaveBeenCalled();
    expect((draggable.vm as any).move(0, 2)).toBe(true);
    expect(onReorderOnce).toHaveBeenCalledTimes(1);
    if (action !== "accept") expect((draggable.vm as any).move(0, 1)).toBe(false);
    await flushPromises();
    expect(rows.value.map(row => row.id)).toEqual(action === "accept" ? [1, 3, 2] : [2, 1, 3]);
    if (action === "accept") {
      expect(sortOrder.value).toEqual([]);
      expect((draggable.vm as any).error).toBeNull();
      sortOrder.value = [{ field: "name", direction: "asc" }];
      await flushPromises();
    }
    expect((draggable.vm as any).move(0, 1)).toBe(false);
    expect((draggable.vm as any).error?.message).toMatch(/sortOrder.*reorder|reorder.*sortOrder/i);
    expect(onReorderOnce).toHaveBeenCalledTimes(1);
    expect(draggable.emitted("reorder")).toHaveLength(1);
    expect(draggable.emitted("update:rows")).toBeUndefined();
    expect(errorHandler).toHaveBeenCalledTimes(action === "throw" ? 1 : 0);
  });

  it("retains ordinary reorder ownership after the accompanying once listener is consumed", async () => {
    const rows = ref(records());
    const sortOrder = ref<{ field: string; direction: string }[]>([{ field: "name", direction: "asc" }]);
    const onReorder = vi.fn((event: RowDragReorderEvent<Row>) => {
      rows.value = event.rows;
      sortOrder.value = event.nextSortOrder!;
    });
    const onReorderOnce = vi.fn();
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: rows.value, sortOrder: sortOrder.value,
      fields: ["__handle", "name"], sortedRowDrag: "manual-on-drop", onReorder, onReorderOnce }) }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect((draggable.vm as any).move(0, 2)).toBe(true);
    await flushPromises();
    expect(sortOrder.value).toEqual([]);
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorderOnce).toHaveBeenCalledTimes(1);
    sortOrder.value = [{ field: "name", direction: "asc" }];
    await flushPromises();
    expect((draggable.vm as any).move(0, 1)).toBe(true);
    await flushPromises();
    expect(sortOrder.value).toEqual([]);
    expect(onReorder).toHaveBeenCalledTimes(2);
    expect(onReorderOnce).toHaveBeenCalledTimes(1);
    expect((draggable.vm as any).error).toBeNull();
  });

  it.each([true, false])("keeps controlled header-click sorting connected through descending keyboard %s", async accept => {
    const manualRows = ref(records());
    const original = manualRows.value.slice();
    const sortOrder = ref<{ field: string; direction: string }[]>([]);
    const displayed = computed(() => sortOrder.value.length ? manualRows.value.slice().sort((first, second) =>
      first.name.localeCompare(second.name) * (sortOrder.value[0].direction === "desc" ? -1 : 1)) : manualRows.value);
    const onReorder = vi.fn((event: RowDragReorderEvent<Row>) => {
      if (!accept) return;
      manualRows.value = event.rows;
      sortOrder.value = event.nextSortOrder!;
    });
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: displayed.value, sortOrder: sortOrder.value,
      fields: ["__handle", { name: "name", sortField: "name" }], sortedRowDrag: "manual-on-drop", onReorder }) }), { attachTo: document.body });
    await flushPromises();
    const header = wrapper.find("th.sortable");
    await header.trigger("click");
    await header.trigger("click");
    await flushPromises();
    const table = wrapper.findComponent(Vuetable).vm as any;
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect(table.order).toBe(sortOrder.value);
    expect(sortOrder.value[0].direction).toBe("desc");
    expect(table.tableData.map((row: Row) => row.id)).toEqual([3, 1, 2]);
    expect((draggable.vm as any).ready).toBe(true);
    await wrapper.find(".vuetable-drag-handle").trigger("keydown", { altKey: true, key: "ArrowDown" });
    await flushPromises();
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder.mock.calls[0][0]).toMatchObject({ id: 3, oldIndex: 0, newIndex: 1, nextSortOrder: [] });
    expect(onReorder.mock.calls[0][0].rows.map(row => row.id)).toEqual([1, 3, 2]);
    expect(draggable.emitted("update:rows")).toBeUndefined();
    expect(original.map(row => row.id)).toEqual([2, 1, 3]);
    if (accept) {
      expect(sortOrder.value).toEqual([]);
      expect(table.order).toBe(sortOrder.value);
      expect(table.tableData.map((row: Row) => row.id)).toEqual([1, 3, 2]);
      await header.trigger("click");
      await flushPromises();
      expect(table.order).toBe(sortOrder.value);
      expect(sortOrder.value[0].direction).toBe("asc");
      expect(table.tableData.map((row: Row) => row.id)).toEqual([2, 1, 3]);
    } else {
      expect(sortOrder.value[0].direction).toBe("desc");
      expect(table.tableData.map((row: Row) => row.id)).toEqual([3, 1, 2]);
      expect(wrapper.find("[aria-live]").text()).not.toContain("Row moved");
    }
  });

  it.each(["reject", "rows-only", "sort-only", "throw"])("does not announce success or auto-rollback when the wrapper owner chooses %s", async action => {
    const rows = ref(records());
    const original = rows.value.slice();
    const sortOrder = ref([{ field: "name", direction: "asc" }]);
    const errorHandler = vi.fn();
    const onReorder = vi.fn((event: RowDragReorderEvent<Row>) => {
      if (action === "throw") throw new Error("wrapper owner refused");
      if (action === "rows-only") rows.value = event.rows;
      if (action === "sort-only") sortOrder.value = [];
    });
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: rows.value, sortOrder: sortOrder.value,
      fields: ["__handle", "name"], sortedRowDrag: "manual-on-drop", onReorder }) }), { attachTo: document.body, global: { config: { errorHandler } } });
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    const button = wrapper.find(".vuetable-drag-handle");
    (button.element as HTMLButtonElement).focus();
    await button.trigger("keydown", { altKey: true, key: "ArrowDown" });
    await flushPromises();
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(draggable.emitted("update:rows")).toBeUndefined();
    expect(wrapper.find("[aria-live]").text()).not.toContain("Row moved");
    if (action === "rows-only" || action === "sort-only") expect((draggable.vm as any).error?.message).toMatch(/together|atomic/i);
    else {
      expect(rows.value).toEqual(original);
      expect(sortOrder.value).toHaveLength(1);
      expect(document.activeElement).toBe(button.element);
    }
    if (action === "rows-only") expect(rows.value.map(row => row.id)).toEqual([1, 2, 3]);
    if (action === "sort-only") expect(sortOrder.value).toEqual([]);
    if (action === "throw") expect(errorHandler).toHaveBeenCalledTimes(1);
  });

  it.each(["unbound", "undefined", "listener-missing"])("refuses %s controlled ownership with an actionable diagnostic", async missing => {
    const wrapper = mount(VuetableDraggable, { props: { rows: records(), fields: ["__handle", "name"], sortedRowDrag: "manual-on-drop",
      ...(missing === "unbound" ? {} : { sortOrder: missing === "undefined" ? undefined : [{ field: "name", direction: "asc" }] }),
      ...(missing === "listener-missing" ? {} : { onReorder: vi.fn() }) } });
    await flushPromises();
    const table = wrapper.findComponent(Vuetable).vm as any;
    if (missing !== "listener-missing") table.orderBy("name", "asc");
    await flushPromises();
    expect((wrapper.vm as any).move(0, 1)).toBe(false);
    expect((wrapper.vm as any).error?.message).toMatch(/sortOrder.*reorder|reorder.*sortOrder/i);
    expect(wrapper.emitted("reorder")).toBeUndefined();
    expect(wrapper.emitted("update:rows")).toBeUndefined();
  });

  it("emits only the combined sorted proposal, then preserves update:rows -> reorder when unsorted", async () => {
    const rows = ref(records());
    const sortOrder = ref([{ field: "name", direction: "asc" }]);
    const events: string[] = [];
    const onReorder = vi.fn((event: RowDragReorderEvent<Row>) => {
      events.push("reorder");
      rows.value = event.rows;
      if (event.nextSortOrder) sortOrder.value = event.nextSortOrder;
    });
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: rows.value, sortOrder: sortOrder.value,
      fields: ["__handle", "name"], sortedRowDrag: "manual-on-drop", onReorder, "onUpdate:rows": () => events.push("update:rows") }) }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect((draggable.vm as any).move(0, 2)).toBe(true);
    await flushPromises();
    expect(events).toEqual(["reorder"]);
    expect(sortOrder.value).toEqual([]);
    expect(toRaw(rows.value[2]).id).toBe(2);
    expect(draggable.emitted("update:rows")).toBeUndefined();
    expect(wrapper.findComponent(Vuetable).attributes("sorted-row-drag")).toBeUndefined();
    expect((draggable.vm as any).move(0, 1)).toBe(true);
    await flushPromises();
    expect(events).toEqual(["reorder", "update:rows", "reorder"]);
    expect(onReorder.mock.calls[1][0]).not.toHaveProperty("nextSortOrder");
  });

  it("revalidates listener removal and explicit undefined bindings", async () => {
    const binding = ref<Record<string, any>>({ sortOrder: [{ field: "name", direction: "asc" }], onReorder: vi.fn() });
    const wrapper = mount(defineComponent({ setup: () => () => h(VuetableDraggable, { rows: records(), fields: ["__handle", "name"],
      sortedRowDrag: "manual-on-drop", ...binding.value }) }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect((draggable.vm as any).move(0, 1)).toBe(true);
    delete binding.value.onReorder;
    await flushPromises();
    expect((draggable.vm as any).move(0, 1)).toBe(false);
    expect((draggable.vm as any).error).not.toBeNull();
    binding.value.onReorder = vi.fn();
    await flushPromises();
    expect((draggable.vm as any).move(0, 1)).toBe(true);
    binding.value.sortOrder = undefined;
    await flushPromises();
    (wrapper.findComponent(Vuetable).vm as any).orderBy("name", "asc");
    await flushPromises();
    expect((draggable.vm as any).move(0, 1)).toBe(false);
  });
});
