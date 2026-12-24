import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore
import Sortable from "sortablejs";
import Vuetable from "vuetable-next/vue3/table";
import { useRowDrag } from "../src/dnd/useRowDrag";
import { useColumnDrag } from "../src/dnd/useColumnDrag";

let currentEngine = Sortable;
enableAutoUnmount(afterEach);
afterEach(() => {
  currentEngine.active?._onDrop(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
  vi.doUnmock("sortablejs");
});

async function fixture (kind: "row" | "column", extra: Record<string, any> = {}, createRow = useRowDrag, createColumn = useColumnDrag) {
  const table = ref<any>(null);
  const revision = ref(0);
  const disabled = ref(false);
  const onReorder = vi.fn();
  const rows = [{ id: 1, a: "Ada", b: "Lovelace" }, { id: 2, a: "Grace", b: "Hopper" }];
  const fields = kind === "row" ? ["__handle", "a", "b"] : ["a", "b"];
  let controller: ReturnType<typeof useRowDrag>;
  let renders = 0;
  const wrapper = mount(defineComponent({
    setup () {
      controller = kind === "row" ? createRow(table, { onReorder, disabled }) : createColumn(table, { onReorder, disabled });
      return () => {
        renders++;
        return h("div", [
          h(Vuetable, { ref: table, apiMode: false, fields, data: rows, ...extra }),
          h("output", renders < 8 ? controller.error.value?.message : "render loop stopped"),
          h("span", revision.value)
        ]);
      };
    }
  }), { attachTo: document.body });
  await flushPromises();
  return { wrapper, table, revision, disabled, rows, fields, onReorder, controller: controller!, renders: () => renders };
}

function geometry (parent: HTMLElement, kind: "row" | "column") {
  const cells = Array.from(parent.querySelectorAll(kind === "row" ? ":scope > tr[item-index]" : ":scope > th")) as HTMLElement[];
  vi.spyOn(parent, "getBoundingClientRect").mockReturnValue({ left: 0, right: kind === "row" ? 200 : cells.length * 100, top: 0, bottom: kind === "row" ? cells.length * 40 : 40 } as DOMRect);
  cells.forEach((cell, index) => {
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ left: kind === "row" ? 0 : index * 100, right: kind === "row" ? 200 : (index + 1) * 100,
      top: kind === "row" ? index * 40 : 0, bottom: kind === "row" ? (index + 1) * 40 : 40 } as DOMRect);
  });
  return () => {
    const target = cells.at(-1)!;
    const coordinates = { bubbles: true, cancelable: true, clientX: kind === "row" ? 100 : cells.length * 100 - 25, clientY: kind === "row" ? cells.length * 40 - 10 : 20 };
    target.dispatchEvent(new MouseEvent("mousemove", coordinates));
    target.dispatchEvent(new MouseEvent("mouseup", coordinates));
  };
}

describe("DND01 stable rendered diagnostics", () => {
  it("keeps icon initialization failures stable in a rendered owner and recovers after CSS replacement", async () => {
    const renderIcon = vi.fn(() => { throw new Error("icon renderer unavailable"); });
    const css = reactive<Record<string, any>>({ columnDragIcon: "app-grip", renderIcon });
    const state = await fixture("column", { unstyled: true, css });
    const diagnostic = state.controller.error.value;
    expect(diagnostic?.message).toContain("icon renderer unavailable");
    expect(state.renders()).toBeLessThan(5);
    const attempts = renderIcon.mock.calls.length;
    for (let update = 0; update < 3; update++) {
      state.revision.value++;
      await flushPromises();
      expect(state.controller.error.value).toBe(diagnostic);
    }
    expect(renderIcon).toHaveBeenCalledTimes(attempts);
    css.renderIcon = () => '<svg class="renderer-recovered"></svg>';
    await flushPromises();
    expect(state.controller.error.value).toBeNull();
    expect(state.wrapper.findAll(".vuetable-column-drag-handle .renderer-recovered")).toHaveLength(2);
    expect(state.controller.move(0, 1)).toBe(true);
  });

  it("publishes an unchanged column configuration error only once", async () => {
    const state = await fixture("column", { fields: ["a", "a"] });
    const diagnostic = state.controller.error.value;
    expect(diagnostic?.message).toContain("identities");
    expect(state.renders()).toBeLessThan(5);
    for (let update = 0; update < 3; update++) {
      state.revision.value++;
      await flushPromises();
      expect(state.controller.error.value).toBe(diagnostic);
    }
  });

  it.each(["row", "column"] as const)("keeps %s peer failures stable until explicit refresh or relevant changes", async kind => {
    vi.resetModules();
    let attempts = 0;
    let unavailable = true;
    vi.doMock("sortablejs", () => ({ get default () {
      attempts++;
      if (unavailable) throw new Error("peer unavailable");
      return Sortable;
    } }));
    const { useRowDrag: createRow } = await import("../src/dnd/useRowDrag");
    const { useColumnDrag: createColumn } = await import("../src/dnd/useColumnDrag");
    const state = await fixture(kind, kind === "column" ? { columnOrder: [] } : {}, createRow, createColumn);
    const diagnostic = state.controller.error.value;
    expect(diagnostic?.message).toContain("Install sortablejs");
    expect(attempts).toBe(1);
    expect(state.renders()).toBeLessThan(5);
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.controller.error.value).toBe(diagnostic);
    for (let update = 0; update < 3; update++) {
      state.revision.value++;
      await flushPromises();
      expect(state.controller.error.value).toBe(diagnostic);
      expect(attempts).toBe(1);
    }
    state.controller.refresh();
    await flushPromises();
    expect(attempts).toBe(2);
    state.table.value.bodyRevision++;
    await flushPromises();
    expect(attempts).toBe(3);
    if (kind === "column") {
      state.table.value.tableFields[1].name = "a";
      await flushPromises();
      expect(state.controller.error.value?.message).toContain("identities");
      expect(attempts).toBe(3);
      state.table.value.tableFields[1].name = "b";
      await flushPromises();
      expect(state.controller.error.value?.message).toContain("Install sortablejs");
      expect(attempts).toBe(4);
    }
    unavailable = false;
    state.controller.refresh();
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.error.value).toBeNull();
  });
});

describe("DND02 real Sortable callback cleanup", () => {
  it.each(["row", "column"] as const)("restores %s DOM and releases the engine when the owner throws", async kind => {
    vi.resetModules();
    const { default: Sortable } = await import("sortablejs");
    currentEngine = Sortable;
    const { useRowDrag: createRow } = await import("../src/dnd/useRowDrag");
    const { useColumnDrag: createColumn } = await import("../src/dnd/useColumnDrag");
    const state = await fixture(kind, kind === "column" ? { columnOrder: [] } : {}, createRow, createColumn);
    await vi.waitFor(() => expect(state.controller.ready.value).toBe(true));
    const parent = state.wrapper.find(kind === "row" ? "tbody" : "thead tr").element as HTMLElement;
    const original = Array.from(parent.childNodes);
    const item = parent.querySelector(kind === "row" ? "tr[item-index]" : "#_a") as HTMLElement;
    const driver = Sortable.get(parent);
    const release = geometry(parent, kind);
    const ownerError = new Error("owner failure");
    state.onReorder.mockImplementation(() => { throw new Error("owner failure"); });
    const drop = () => {
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
      item.querySelector("button")!.dispatchEvent(down);
      driver._dragStarted(false, down);
      expect(Sortable.active).toBe(driver);
      expect(Sortable.dragged).toBe(item);
      release();
      expect(Array.from(parent.childNodes)).toEqual(original);
    };
    let escaped: unknown;
    try { drop(); } catch (failure) { escaped = failure; }
    expect(Array.from(parent.childNodes)).toEqual(original);
    expect(Sortable.active).toBeNull();
    expect(Sortable.dragged).toBeNull();
    expect(escaped).toBeUndefined();
    expect(state.controller.error.value?.message).toContain("owner failure");
    const diagnostic = state.controller.error.value;
    await flushPromises();
    expect(state.controller.error.value).toBe(diagnostic);
    expect(() => drop()).not.toThrow();
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(2);
    expect(state.controller.error.value).toBe(diagnostic);
    state.onReorder.mockImplementation(() => {});
    expect(() => drop()).not.toThrow();
    expect(state.onReorder).toHaveBeenCalledTimes(3);
    if (kind === "column") expect(state.controller.error.value).toBeNull();
    expect(Sortable.active).toBeNull();
    expect(Sortable.dragged).toBeNull();
    state.onReorder.mockImplementation(() => { throw ownerError; });
    expect(() => state.controller.move(0, 1)).toThrow(ownerError);
    await nextTick();
  });
});

describe("DND04 real Sortable cross-controller teardown", () => {
  async function controllers () {
    vi.resetModules();
    const { default: engine } = await import("sortablejs");
    currentEngine = engine;
    const { useRowDrag: createRow } = await import("../src/dnd/useRowDrag");
    const { useColumnDrag: createColumn } = await import("../src/dnd/useColumnDrag");
    return { engine, createRow, createColumn };
  }

  async function draggable (kind: "row" | "column", runtime: Awaited<ReturnType<typeof controllers>>) {
    const state = await fixture(kind, kind === "column" ? { columnOrder: [] } : {}, runtime.createRow, runtime.createColumn);
    await vi.waitFor(() => expect(state.controller.ready.value).toBe(true));
    const parent = state.wrapper.find(kind === "row" ? "tbody" : "thead tr").element as HTMLElement;
    const original = Array.from(parent.childNodes);
    const item = parent.querySelector(kind === "row" ? "tr[item-index]" : "#_a") as HTMLElement;
    const release = geometry(parent, kind);
    const start = (pickup = false, corrupt = true) => {
      const driver = runtime.engine.get(parent);
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
      item.querySelector("button")!.dispatchEvent(down);
      if (!pickup) driver._dragStarted(false, down);
      expect(runtime.engine.dragged).toBe(item);
      if (corrupt) parent.appendChild(item);
      return driver;
    };
    return { ...state, parent, original, item, start, release, driver: runtime.engine.get(parent) };
  }

  const scenarios = (["row", "column"] as const).flatMap(active => (["row", "column"] as const).flatMap(inactive =>
    (["disable", "refresh", "unmount"] as const).flatMap(action => [false, true].map(pickup => ({ active, inactive, action, pickup })))));

  it.each(scenarios)("restores $active before inactive $inactive $action (pickup=$pickup)", async ({ active, inactive, action, pickup }) => {
    const runtime = await controllers();
    const first = await draggable(active, runtime);
    const second = await draggable(inactive, runtime);
    const oldDriver = first.start(pickup);
    expect(Array.from(first.parent.childNodes)).not.toEqual(first.original);
    let restoredAtDestroy = false;
    const actualDestroy = second.driver.destroy.bind(second.driver);
    const teardown = vi.spyOn(second.driver, "destroy").mockImplementation(() => {
      restoredAtDestroy = first.original.every((node, index) => first.parent.childNodes[index] === node) && !first.controller.ready.value;
      actualDestroy();
    });
    if (action === "disable") second.disabled.value = true;
    if (action === "refresh") second.controller.refresh();
    if (action === "unmount") second.wrapper.unmount();
    await flushPromises();
    if (inactive === "row" && action === "refresh") {
      expect(teardown).not.toHaveBeenCalled();
      expect(Array.from(first.parent.childNodes)).not.toEqual(first.original);
      first.controller.cancel();
    } else {
      expect(teardown).toHaveBeenCalledTimes(1);
      expect(restoredAtDestroy).toBe(true);
      expect(oldDriver.el).toBeNull();
    }
    expect(Array.from(first.parent.childNodes)).toEqual(first.original);
    expect(first.rows.map(row => row.id)).toEqual([1, 2]);
    expect(first.fields).toEqual(active === "row" ? ["__handle", "a", "b"] : ["a", "b"]);
    expect(runtime.engine.active).toBeNull();
    expect(runtime.engine.dragged).toBeNull();
    expect(() => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }))).not.toThrow();
    oldDriver.options.onEnd({ item: first.item });
    expect(first.onReorder).not.toHaveBeenCalled();
    expect(second.onReorder).not.toHaveBeenCalled();
    await flushPromises();
    await vi.waitFor(() => expect(first.controller.ready.value).toBe(true));
    first.start(false, false);
    first.release();
    expect(first.onReorder).toHaveBeenCalledTimes(1);
    expect(Array.from(first.parent.childNodes)).toEqual(first.original);
    expect(runtime.engine.active).toBeNull();
    expect(runtime.engine.dragged).toBeNull();
  });

  it("coordinates controllers from separate module instances through their document", async () => {
    const firstRuntime = await controllers();
    const first = await draggable("row", firstRuntime);
    const secondRuntime = await controllers();
    const second = await draggable("column", secondRuntime);
    const oldDriver = first.start();
    second.controller.refresh();
    expect(Array.from(first.parent.childNodes)).toEqual(first.original);
    expect(oldDriver.el).toBeNull();
    expect(firstRuntime.engine.active).toBeNull();
    expect(first.onReorder).not.toHaveBeenCalled();
  });

  it("broadcasts a nested teardown so a third controller's new pickup is restored first", async () => {
    const runtime = await controllers();
    const third = await draggable("row", runtime);
    const broadcasts: any[] = [];
    let second: Awaited<ReturnType<typeof draggable>>;
    const createPickup = (event: Event) => {
      const requested = (event as CustomEvent).detail.driver;
      broadcasts.push(requested);
      if (requested === second.driver) {
        third.driver.options.onChoose({ item: third.item });
        third.parent.appendChild(third.item);
      }
    };
    document.addEventListener("vuetable-dnd-before-destroy", createPickup);
    try {
      const first = await draggable("row", runtime);
      second = await draggable("column", runtime);
      const oldDriver = first.start();
      const actualDestroy = oldDriver.destroy.bind(oldDriver);
      let thirdRestoredAtDestroy = false;
      vi.spyOn(oldDriver, "destroy").mockImplementation(() => {
        thirdRestoredAtDestroy = third.original.every((node, index) => third.parent.childNodes[index] === node);
        actualDestroy();
      });
      second.controller.refresh();
      expect(broadcasts.map(driver => driver === second.driver ? "second" : driver === oldDriver ? "first" : "third")).toEqual(["second", "third", "first"]);
      expect(thirdRestoredAtDestroy).toBe(true);
      expect(Array.from(first.parent.childNodes)).toEqual(first.original);
      expect(Array.from(third.parent.childNodes)).toEqual(third.original);
      expect(first.onReorder).not.toHaveBeenCalled();
      expect(third.onReorder).not.toHaveBeenCalled();
      expect(runtime.engine.active).toBeNull();
      expect(runtime.engine.dragged).toBeNull();
    } finally {
      document.removeEventListener("vuetable-dnd-before-destroy", createPickup);
    }
  });

  it("retains each document listener until its actual driver teardown returns", async () => {
    const runtime = await controllers();
    const first = await draggable("row", runtime);
    const second = await draggable("column", runtime);
    const oldDriver = first.start();
    const removals = vi.spyOn(document, "removeEventListener");
    const count = () => removals.mock.calls.filter(([name]) => name === "vuetable-dnd-before-destroy").length;
    const observed: number[] = [];
    const destroyFirst = oldDriver.destroy.bind(oldDriver);
    const destroySecond = second.driver.destroy.bind(second.driver);
    vi.spyOn(oldDriver, "destroy").mockImplementation(() => { observed.push(count()); destroyFirst(); });
    vi.spyOn(second.driver, "destroy").mockImplementation(() => { observed.push(count()); destroySecond(); });
    try {
      second.controller.refresh();
      expect(observed).toEqual([0, 1]);
      expect(count()).toBe(2);
    } finally {
      removals.mockRestore();
    }
  });
});
