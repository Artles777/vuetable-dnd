import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref, toRaw } from "vue";
import type * as VueDemiRuntime from "vue-demi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { VuetableColumn } from "vuetable-next/vue3";
import { VuetableFieldHandle } from "vuetable-next/vue3";
import { VuetableFieldCheckbox } from "vuetable-next/vue3";
import { useColumnDrag } from "../src/dnd/useColumnDrag";
import type { ColumnDragField, ColumnDragOptions } from "../src/dnd/useColumnDrag";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
const subscriptions = vi.hoisted(() => ({ entries: [] as { source: () => unknown; deep: boolean }[] }));
vi.mock("vue-demi", async importOriginal => {
  const runtime = await importOriginal<typeof VueDemiRuntime>();
  return { ...runtime, watch: (...args: any[]) => {
    if (typeof args[0] === "function") subscriptions.entries.push({ source: args[0], deep: args[2]?.deep === true });
    return (runtime.watch as (...args: any[]) => any)(...args);
  } };
});
vi.mock("sortablejs", () => ({ default: class {
  options: any;

  destroy = vi.fn();

  constructor (header: HTMLElement, options: any) {
    this.options = options;
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  drivers.instances.length = 0;
  subscriptions.entries.length = 0;
});

async function fixture (source: ColumnDragField[] = ["first", "second", "third"], extra: Record<string, any> = {}, options: Partial<ColumnDragOptions> = {}, initialDeclarations: Record<string, any>[] = []) {
  const fields = ref(source);
  const props = ref<Record<string, any>>({ columnOrder: [], ...extra });
  const table = ref<any>(null);
  const disabled = ref(false);
  const loading = ref(false);
  const key = ref(0);
  const declarations = ref(initialDeclarations);
  const onReorder = vi.fn();
  const configuration = { onReorder, disabled, loading, ...options };
  let controller: ReturnType<typeof useColumnDrag>;
  let ownedSubscriptions: typeof subscriptions.entries;
  const wrapper = mount(defineComponent({
    setup () {
      const start = subscriptions.entries.length;
      controller = useColumnDrag(table, configuration);
      ownedSubscriptions = subscriptions.entries.slice(start);
      return () => h(Vuetable, { ref: table, key: key.value, fields: fields.value, apiMode: false, data: [], ...props.value }, declarations.value.length ? {
        default: () => declarations.value.map(({ header, cell, ...column }) => h(VuetableColumn, { key: column.field, ...column }, { header, default: cell }))
      } : undefined);
    }
  }), { attachTo: document.body, global: { components: { "custom-handle": VuetableFieldHandle, "custom-checkbox": VuetableFieldCheckbox } } });
  await flushPromises();
  const header = () => wrapper.findAll("thead tr").at(-1)!.element as HTMLElement;
  const cells = () => Array.from(header().children).filter(cell => !cell.classList.contains("vuetable-th-gutter")) as HTMLElement[];
  return { wrapper, fields, props, table, disabled, loading, key, declarations, configuration, subscriptions: ownedSubscriptions!, onReorder, controller: controller!, header, cells, driver: () => drivers.instances.at(-1) };
}

function choose (state: Awaited<ReturnType<typeof fixture>>, index = 0, widths = state.cells().map(() => 100), grabOffset = widths[index] / 2) {
  vi.spyOn(state.header(), "getBoundingClientRect").mockImplementation(() => ({ left: 0, right: widths.reduce((total, width) => total + width, 0), top: 0, bottom: 40 } as DOMRect));
  state.cells().forEach((cell, position) => {
    vi.spyOn(cell, "getBoundingClientRect").mockImplementation(() => {
      const left = widths.slice(0, position).reduce((total, width) => total + width, 0);
      return { left, right: left + widths[position], width: widths[position], top: 0, bottom: 40, height: 40 } as DOMRect;
    });
  });
  const item = state.cells()[index];
  const driver = state.driver();
  const startX = item.getBoundingClientRect().left + grabOffset;
  driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: startX, clientY: 20 }) });
  driver.options.onStart({ item });
  return { item, driver, startX };
}

function moveAt (state: Awaited<ReturnType<typeof fixture>>, clientX: number, type = "mousemove") {
  const target = state.cells().find(cell => {
    const bounds = cell.getBoundingClientRect();
    return clientX >= bounds.left && clientX < bounds.right;
  }) || document.body;
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 20 }));
}

function aim (state: Awaited<ReturnType<typeof fixture>>, index: number, after = true) {
  const target = state.cells()[index];
  const point = { bubbles: true, clientX: index * 100 + (after ? 75 : 25), clientY: 20 };
  target.dispatchEvent(new MouseEvent("mousemove", point));
  target.dispatchEvent(new MouseEvent("mouseup", point));
}

describe("bounded column dragging with controlled or internal order", () => {
  it.each([false, true])("keeps native header attributes attached to DnD identity (fixed=%s)", async fixed => {
    const state = await fixture([
      { name: "first", width: "145px", headerAttrs: { title: "First hint", "data-qa": "first", id: "hijacked", "data-vuetable-column": "wrong", class: "bad", style: "display:none" } },
      { name: "second", headerAttrs: { title: "Second hint", "aria-hidden": false } },
      { name: "third", headerAttrs: { "data-qa": "third" } }
    ], { tableHeight: fixed ? "200px" : null });
    state.onReorder.mockImplementation(event => { state.props.value.columnOrder = event.order; });
    const original = state.cells()[0];
    expect(original.id).toBe("_first");
    expect(original.getAttribute("title")).toBe("First hint");
    expect(original.getAttribute("data-qa")).toBe("first");
    expect(original.getAttribute("data-vuetable-column")).not.toBe("wrong");
    expect(original.style.width).toBe("145px");
    expect(original.classList.contains("bad")).toBe(false);
    const { item, driver } = choose(state);
    aim(state, 2);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledOnce();
    expect(state.props.value.columnOrder).toEqual(["second", "third", "first"]);
    expect(state.cells()[2]).toBe(original);
    expect(original.getAttribute("title")).toBe("First hint");
    expect(original.getAttribute("data-qa")).toBe("first");
    expect(state.cells()[0].getAttribute("aria-hidden")).toBe("false");
  });

  it.each([
    { change: "shrink", width: 320, resizedWidth: 80, grabOffset: 160, pointerX: 201 },
    { change: "grow", width: 80, resizedWidth: 320, grabOffset: 40, pointerX: 81 }
  ].flatMap(scenario => ["resize", "move", "release", "finish"].map(trigger => ({ ...scenario, trigger }))))("COLUMN-GEOMETRY-RESIZE-01 cancels a $change gesture on $trigger without committing stale geometry", async ({ width, resizedWidth, grabOffset, pointerX, trigger }) => {
    const state = await fixture();
    const widths = [width, 80, 80];
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state, 0, widths, grabOffset);
    moveAt(state, pointerX, "dragover");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    if (trigger === "finish") moveAt(state, pointerX, "mouseup");
    widths[0] = resizedWidth;
    if (trigger === "resize") window.dispatchEvent(new Event("resize"));
    if (trigger === "move") moveAt(state, pointerX, "dragover");
    if (trigger === "release") moveAt(state, pointerX, "mouseup");
    if (trigger === "finish") driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    expect(document.querySelector("[data-vuetable-column-drag-image]")).toBeNull();
    expect(document.querySelector("[data-vuetable-column-drag-style]")).toBeNull();
    expect(item.classList.contains("vuetable-dnd-source")).toBe(false);
    expect(item.style.outline).toBe("");
    expect(Array.from(state.header().childNodes)).toEqual(original);
    moveAt(state, pointerX, "mouseup");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["Escape", "touchcancel", "controller"])("COLUMN-GEOMETRY-RESIZE-01 cleans up %s cancellation after a source resize and allows a fresh gesture", async cancellation => {
    const state = await fixture();
    const widths = [320, 80, 80];
    const { item, driver } = choose(state, 0, widths, 160);
    moveAt(state, 201, "dragover");
    widths[0] = 80;
    if (cancellation === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    if (cancellation === "touchcancel") document.dispatchEvent(new Event("touchcancel"));
    if (cancellation === "controller") state.controller.cancel();
    window.dispatchEvent(new Event("resize"));
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    await flushPromises();
    const next = choose(state, 0, widths, 40);
    window.dispatchEvent(new Event("resize"));
    moveAt(state, 81, "mouseup");
    next.driver.options.onEnd({ item: next.item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: 0, newIndex: 1 }));
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
  });

  it.each([
    { widths: [320, 80], source: 0, direction: 1, expected: 1, marker: "400px" },
    { widths: [80, 320], source: 1, direction: -1, expected: 0, marker: "0px" },
    { widths: [80, 320], source: 0, direction: 1, expected: 1, marker: "400px" },
    { widths: [320, 80], source: 1, direction: -1, expected: 0, marker: "0px" }
  ].flatMap(scenario => [8, scenario.widths[scenario.source] / 2, scenario.widths[scenario.source] - 8].map(grabOffset => ({ ...scenario, grabOffset }))))("inserts by translated edges for $widths from $source with grab $grabOffset", async ({ widths, source, direction, expected, marker, grabOffset }) => {
    const state = await fixture(["first", "second"]);
    const original = Array.from(state.header().childNodes);
    const { item, driver, startX } = choose(state, source, widths, grabOffset);
    moveAt(state, startX + direction * 39);
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    moveAt(state, startX + direction * 41);
    const indicator = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(indicator.style.display).toBe("block");
    expect(indicator.style.left).toBe(marker);
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("allowed");
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    moveAt(state, startX + direction * 41, "mouseup");
    expect(state.onReorder).not.toHaveBeenCalled();
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: source, newIndex: expected }));
    expect(Array.from(state.header().childNodes)).toEqual(original);
  });

  it("shows the marker for the reproduced Campaign drag before the pointer reaches Clicks midpoint", async () => {
    const state = await fixture(["service", "Campaign", "Clicks"]);
    const { item, driver } = choose(state, 1, [154, 170, 130], 99);
    moveAt(state, 360, "dragover");
    expect(document.querySelector<HTMLElement>(".vuetable-column-drag-preview")!.style.left).toBe("261px");
    const indicator = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(indicator.style.display).toBe("block");
    expect(indicator.style.left).toBe("454px");
    moveAt(state, 360, "drop");
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: 1, newIndex: 2 }));
  });

  it("can lead the actual pointer by multiple narrow neighbours without reordering during hover", async () => {
    const state = await fixture();
    const original = Array.from(state.header().childNodes);
    const { item, driver, startX } = choose(state, 0, [320, 40, 40]);
    moveAt(state, startX + 61);
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.left).toBe("400px");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    moveAt(state, startX + 61, "mouseup");
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: 0, newIndex: 2 }));
  });

  it.each(["service", "hidden-service", "fixed", "group"])("does not let the leading edge skip a %s barrier ahead of the pointer", async barrier => {
    const fields = barrier === "hidden-service"
      ? ["first", { name: "__handle", visible: false }, "second", "third"]
      : [{ name: "first", group: "X" }, { name: barrier === "service" ? "__handle" : "second", group: barrier === "group" ? "Y" : "X", fixed: barrier === "fixed" ? "left" : false }, { name: "third", group: "X" }];
    const state = await fixture(fields, { fixedMode: "in-place", groupBy: "group" });
    const { item, driver, startX } = choose(state, 0, [320, 40, 40]);
    moveAt(state, startX + 61, "mouseup");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["service", "checkbox", "hidden-service", "fixed", "group"].flatMap(barrier => [1, -1].map(direction => ({ barrier, direction }))))("clamps the translated edge before a $barrier barrier in direction $direction while the pointer stays valid", async ({ barrier, direction }) => {
    const obstacle = { name: barrier === "service" || barrier === "hidden-service" ? "__handle" : barrier === "checkbox" ? "__checkbox" : "barrier", group: barrier === "group" ? "Y" : "X", fixed: barrier === "fixed" ? "left" : false, visible: barrier !== "hidden-service" };
    const fields = [{ name: "a", group: "X" }, { name: "b", group: "X" }, obstacle, { name: "c", group: "X" }];
    const state = await fixture(direction === 1 ? fields : fields.slice().reverse(), { fixedMode: "in-place", groupBy: "group" });
    const source = direction === 1 ? 0 : state.cells().length - 1;
    const expected = source + direction;
    const { item, driver } = choose(state, source, state.cells().map(() => 100), direction === 1 ? 10 : 90);
    const pointerX = expected * 100 + (direction === 1 ? 80 : 20);
    const original = Array.from(state.header().childNodes);
    moveAt(state, pointerX, "dragover");
    const marker = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(marker.style.display).toBe("block");
    expect(marker.style.left).toBe(`${(direction === 1 ? expected + 1 : expected) * 100}px`);
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("allowed");
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    moveAt(state, pointerX, "drop");
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: direction === 1 ? 0 : 3, newIndex: direction === 1 ? 1 : 2 }));
  });

  it.each(["service", "checkbox", "hidden-service", "fixed", "group"])("rejects the actual pointer crossing a %s barrier after an allowed clamped hover", async barrier => {
    const obstacle = { name: barrier === "service" || barrier === "hidden-service" ? "__handle" : barrier === "checkbox" ? "__checkbox" : "barrier", group: barrier === "group" ? "Y" : "X", fixed: barrier === "fixed" ? "left" : false, visible: barrier !== "hidden-service" };
    const state = await fixture([{ name: "a", group: "X" }, { name: "b", group: "X" }, obstacle, { name: "c", group: "X" }], { fixedMode: "in-place", groupBy: "group" });
    const { item, driver } = choose(state, 0, state.cells().map(() => 100), 10);
    moveAt(state, 180, "dragover");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    moveAt(state, 250, "drop");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("forbidden");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["body", "footer"])("accepts an edge-led insertion over the actual source column's %s cell", async area => {
    const state = await fixture(["first", "second"], { data: [{ id: 1, first: "A", second: "B" }] });
    const { item, driver, startX } = choose(state, 0, [320, 80]);
    const row = area === "body"
      ? state.wrapper.find("tbody tr[item-index]").element as HTMLTableRowElement
      : (state.header().closest("table") as HTMLTableElement).createTFoot().insertRow();
    if (area === "footer") { row.insertCell(); row.insertCell(); }
    Array.from(row.cells).forEach((cell, index) => {
      const left = index === 0 ? 0 : 320;
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ left, right: index === 0 ? 320 : 400, top: 40, bottom: 80 } as DOMRect);
    });
    const original = Array.from(row.childNodes);
    row.cells[0].dispatchEvent(new MouseEvent("dragover", { bubbles: true, clientX: startX + 41, clientY: 60 }));
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    expect(Array.from(row.childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    row.cells[0].dispatchEvent(new MouseEvent("drop", { bubbles: true, clientX: startX + 41, clientY: 60 }));
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledWith(expect.objectContaining({ oldIndex: 0, newIndex: 1 }));
  });

  it.each([1, -1])("rejects tiny movement across a pointer cell boundary in direction %s", async direction => {
    const state = await fixture(["first", "second"]);
    const source = direction === 1 ? 0 : 1;
    const { item, driver, startX } = choose(state, source, [320, 320], direction === 1 ? 319 : 1);
    moveAt(state, startX + direction * 2, "mouseup");
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("clears and reverses edge-led candidates without sticky targets", async () => {
    const state = await fixture();
    const { item, driver, startX } = choose(state, 1, [80, 320, 80]);
    const indicator = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    moveAt(state, startX + 41);
    expect(indicator.style.left).toBe("480px");
    expect(indicator.style.display).toBe("block");
    moveAt(state, startX + 39);
    expect(indicator.style.display).toBe("none");
    moveAt(state, startX - 41);
    expect(indicator.style.left).toBe("0px");
    expect(indicator.style.display).toBe("block");
    moveAt(state, startX, "mouseup");
    expect(indicator.style.display).toBe("none");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["click", "cancel", "outside", "outside-bounds", "no-release"])("does not commit an edge-led %s gesture", async finish => {
    const state = await fixture(["first", "second"]);
    const { item, driver, startX } = choose(state, 0, [320, 80]);
    if (finish !== "click") {
      moveAt(state, startX + 41);
      expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    }
    if (finish === "click") moveAt(state, startX, "mouseup");
    if (finish === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    if (finish === "outside") document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: startX + 41, clientY: 20 }));
    if (finish === "outside-bounds") moveAt(state, 450, "mouseup");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
  });

  it.each([false, true].flatMap(declarative => ["vuetable-field-", "custom-"].map(prefix => ({ declarative, prefix }))))("excludes service/fixed handles and enforces barriers (declarative=$declarative, prefix=$prefix)", async ({ declarative, prefix }) => {
    const source = ["a", "__handle", "b", "__checkbox", "c", "d", { name: "pinned", fixed: "right" }];
    const declarations = source.map(field => typeof field === "string" ? { field } : { field: field.name, fixed: field.fixed });
    const state = await fixture(declarative ? [] : source, { fieldPrefix: prefix, fixedMode: "in-place", ...(declarative ? { fields: undefined } : {}) }, {}, declarative ? declarations : []);
    expect(state.controller.ready.value).toBe(true);
    const names = state.table.value.tableFields.map((field: any) => field.name);
    for (const name of [`${prefix}handle`, `${prefix}checkbox`, "pinned"]) {
      const index = names.indexOf(name);
      expect(state.cells()[index].querySelector(".vuetable-column-drag-handle")).toBeNull();
      expect(state.controller.move(index, names.indexOf("a"))).toBe(false);
      expect(state.controller.move(names.indexOf("a"), index)).toBe(false);
    }
    expect(state.wrapper.find("thead input[type=checkbox]").exists()).toBe(true);
    expect(state.controller.move(names.indexOf("a"), names.indexOf("b"))).toBe(false);
    expect(state.controller.move(names.indexOf("b"), names.indexOf("c"))).toBe(false);
    const button = state.cells()[names.indexOf("a")].querySelector("button")!;
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    expect(state.onReorder).not.toHaveBeenCalled();
    const { item, driver } = choose(state, names.indexOf("b"));
    aim(state, names.indexOf("c"));
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.controller.move(names.indexOf("c"), names.indexOf("d"))).toBe(true);
  });

  it("keeps hidden service identities as barriers without making hidden group labels barriers", async () => {
    const state = await fixture(["a", { name: "__handle", visible: false }, "b", { name: "__checkbox", visible: false }, "c", "d"]);
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.controller.move(2, 4)).toBe(false);
    expect(state.controller.move(4, 5)).toBe(true);
  });

  it.each(["disabled", "loading"] as const)("retains disabled business handles during temporary %s and recovers without duplicates", async flag => {
    const state = await fixture(["__handle", "__checkbox", "first", "second", { name: "pinned", fixed: "left" }], { fixedMode: "in-place" });
    state[flag].value = true;
    await flushPromises();
    const buttons = state.wrapper.findAll(".vuetable-column-drag-handle");
    expect(buttons).toHaveLength(2);
    expect(buttons.every(button => (button.element as HTMLButtonElement).disabled)).toBe(true);
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(2, 3)).toBe(false);
    state[flag].value = false;
    await flushPromises();
    expect(state.wrapper.findAll(".vuetable-column-drag-handle")).toHaveLength(2);
    expect(state.wrapper.findAll(".vuetable-column-drag-handle").every(button => !(button.element as HTMLButtonElement).disabled)).toBe(true);
    expect(state.controller.move(2, 3)).toBe(true);
  });

  it("renders columnDragIcon classes and falls back to handleIcon only when undefined", async () => {
    const state = await fixture(undefined, { unstyled: true, css: { handleIcon: "app-row-grip", columnDragIcon: "app-column-grip" } });
    expect(state.wrapper.find(".vuetable-column-drag-handle i").attributes("class")).toBe("column-drag-icon app-column-grip");
    state.props.value.css = { handleIcon: "replacement-grip" };
    await flushPromises();
    expect(state.wrapper.find(".vuetable-column-drag-handle i").attributes("class")).toBe("column-drag-icon replacement-grip");
    state.props.value.css = { handleIcon: "must-not-be-used", columnDragIcon: "" };
    await flushPromises();
    expect(state.wrapper.find(".vuetable-column-drag-handle i").exists()).toBe(false);
    expect(state.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
  });

  it("uses trusted renderIcon(classes, options), refreshes CSS replacements, and preserves header-owned content on cleanup", async () => {
    const renderer = vi.fn(() => '<svg class="custom-column-svg"><path d="M0 0h8"/></svg>');
    const state = await fixture([{ name: "first", title: '<svg class="header-owned-icon"></svg>First' }, "second"], { unstyled: true, css: { columnDragIcon: "app-column", renderIcon: renderer } });
    expect(renderer).toHaveBeenCalledWith(["column-drag-icon", "app-column"], "");
    expect(state.wrapper.findAll(".vuetable-column-drag-handle svg")).toHaveLength(2);
    const oldButton = state.wrapper.find(".vuetable-column-drag-handle").element;
    state.props.value.css = { columnDragIcon: "new-column", renderIcon: (classes: string[]) => `<svg class="updated-column-svg" data-classes="${classes.join(" ")}"></svg>` };
    await flushPromises();
    expect(state.wrapper.findAll(".vuetable-column-drag-handle .updated-column-svg")).toHaveLength(2);
    expect(state.wrapper.find(".custom-column-svg").exists()).toBe(false);
    expect(state.wrapper.find(".updated-column-svg").attributes("data-classes")).toBe("column-drag-icon new-column");
    const cell = state.cells()[0];
    const ownIcon = cell.querySelector(".header-owned-icon");
    state.wrapper.unmount();
    expect(cell.querySelector(".vuetable-column-drag-handle")).toBeNull();
    expect(cell.querySelector(".header-owned-icon")).toBe(ownIcon);
    oldButton.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true }));
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("retains an initialization renderer error until its failed content is replaced", async () => {
    let attempts = 0;
    const renderIcon = vi.fn(() => {
      if (++attempts === 1) throw new Error("icon initialization failed");
      return '<svg class="other-column-icon"></svg>';
    });
    const state = await fixture(undefined, { unstyled: true, css: { renderIcon } });
    const diagnostic = state.controller.error.value;
    expect(diagnostic?.message).toContain("icon initialization failed");
    expect(state.wrapper.findAll(".vuetable-column-drag-handle")).toHaveLength(3);
    for (let refresh = 0; refresh < 3; refresh++) {
      state.controller.refresh();
      await flushPromises();
      expect(state.controller.error.value).toBe(diagnostic);
    }
    expect(renderIcon).toHaveBeenCalledTimes(3);
    state.props.value.css = { renderIcon: () => '<svg class="recovered-column-icon"></svg>' };
    await flushPromises();
    expect(state.controller.error.value).toBeNull();
    expect(state.wrapper.findAll(".vuetable-column-drag-handle .recovered-column-icon")).toHaveLength(3);
  });

  it("preserves the CSS receiver for custom icon renderer methods", async () => {
    const renderIcon = vi.fn(function (this: Record<string, any>, classes: string[], options: string) {
      return `<svg class="receiver-icon" data-receiver="${this.columnDragIcon}" data-classes="${classes.join(" ")}" data-options="${options}"></svg>`;
    });
    const state = await fixture(undefined, { css: { columnDragIcon: "receiver-grip", renderIcon } });
    expect(state.wrapper.find(".receiver-icon").attributes("data-receiver")).toBe("receiver-grip");
    expect(renderIcon.mock.contexts[0]).toBe(state.table.value.tableCss);
  });

  it.each([{}, { columnDragIcon: "", renderIcon: () => " <!-- no icon --> " }])("uses the fallback glyph when no meaningful column icon is rendered: %s", async css => {
    const state = await fixture(undefined, { unstyled: true, css });
    expect(state.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
  });

  it.each([[0, 1, false, 1], [0, 1, true, 1], [0, 2, true, 2], [2, 0, false, 0], [2, 1, false, 1], [2, 1, true, 1]])("uses translated column edges from %s over %s (after=%s) to %s without moving headers", async (source, target, after, expected) => {
    const state = await fixture();
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state, source as number);
    aim(state, target as number, after as boolean);
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(source === expected ? 0 : 1);
    if (source !== expected) expect(state.onReorder.mock.calls[0][0].newIndex).toBe(expected);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
  });

  it.each(["fixed", "group", "gutter", "outside"])("clears a valid candidate on %s release", async forbidden => {
    const fields = [{ name: "a", group: "X" }, { name: "b", group: "X" }, { name: "c", group: forbidden === "group" ? "Y" : "X", fixed: forbidden === "fixed" ? "right" : false }];
    const state = await fixture(fields, { groupBy: "group" });
    const { item, driver } = choose(state);
    aim(state, 1);
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    let target: Element = state.cells()[2];
    let clientX = 275;
    if (forbidden === "gutter") {
      target = document.createElement("th");
      target.className = "vuetable-th-gutter";
      state.header().appendChild(target);
      clientX = 325;
    }
    if (forbidden === "outside") target = document.body;
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX, clientY: 20 }));
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("keeps DOM roots with circular __vue__ owners opaque to real Vue 2.6 deep traversal", async () => {
    const { default: Vue2 } = await import("vue2");
    Vue2.config.productionTip = false;
    Vue2.config.devtools = false;
    const state = await fixture();
    const root = state.table.value.$el as HTMLElement;
    let ownerReads = 0;
    const owner = { get sortOrder () { ownerReads++; return root; } };
    Object.defineProperty(root, "__vue__", { configurable: true, enumerable: true, value: owner });
    const watcher = new Vue2();
    const stops: (() => void)[] = [];
    try {
      expect(() => state.subscriptions.forEach(subscription => {
        stops.push(watcher.$watch(subscription.source, () => {}, { deep: subscription.deep }));
      })).not.toThrow();
      expect(ownerReads).toBe(0);
      expect(state.subscriptions.some(subscription => !subscription.deep && subscription.source() === root)).toBe(true);
    } finally {
      delete (root as any).__vue__;
      stops.forEach(stop => stop());
      watcher.$destroy();
    }
  });

  it("captures DOM metadata by identity without reading its Vue owner graph", async () => {
    const state = await fixture([{ name: "a" }, { name: "b" }]);
    const element = document.createElement("div");
    const readOwner = vi.fn(() => { throw new Error("DOM owners must remain opaque"); });
    Object.defineProperty(element, "__vue__", { configurable: true, enumerable: true, get: readOwner });
    (toRaw(state.fields.value[0]) as any).metadata = { element };
    expect(() => state.controller.move(0, 1)).not.toThrow();
    expect(readOwner).not.toHaveBeenCalled();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("restores every header child node synchronously before emitting original definitions", async () => {
    const state = await fixture([{ name: "first" }, "second", { name: "third" }]);
    expect(state.controller.ready.value).toBe(true);
    expect(state.cells()[0].hasAttribute("data-vuetable-column")).toBe(false);
    const anchor = document.createComment("Vue anchor");
    state.header().insertBefore(anchor, state.cells()[1]);
    const original = Array.from(state.header().childNodes);
    state.onReorder.mockImplementation(event => {
      expect(Array.from(state.header().childNodes)).toEqual(original);
      expect(event.fields).not.toBe(state.fields.value);
      expect(event.fields[2]).toBe(state.fields.value[0]);
    });
    const { item, driver } = choose(state);
    expect(driver.options.sort).toBe(false);
    aim(state, 2);
    expect(Array.from(state.header().childNodes)).toEqual(original);
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledWith({ fields: [state.fields.value[1], state.fields.value[2], state.fields.value[0]], order: ["second", "third", "first"], oldIndex: 0, newIndex: 2 });
    await flushPromises();
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.fields.value.map(field => typeof field === "string" ? field : (field as any).name)).toEqual(["first", "second", "third"]);
  });

  it("permutes visible source slots while leaving hidden definitions fixed", async () => {
    const state = await fixture(["first", { name: "hidden", visible: false }, "second", "third"]);
    expect(state.controller.move(0, 3)).toBe(true);
    expect(state.onReorder.mock.calls[0][0]).toEqual({ fields: ["second", state.fields.value[1], "third", "first"], order: ["second", "hidden", "third", "first"], oldIndex: 0, newIndex: 3 });
    expect(state.controller.move(1, 2)).toBe(false);
  });

  it.each(["edges", "in-place"])("keeps fixed definitions immovable in %s mode", async fixedMode => {
    const state = await fixture(["first", { name: "fixed", fixed: "left", fixedOrder: 2 }, "second", "third", { name: "right", fixed: "right", fixedOrder: 1 }], { fixedMode });
    const effective = state.table.value.tableFields.map((field: any) => field.name);
    const first = effective.indexOf("first");
    const fixed = effective.indexOf("fixed");
    expect(state.controller.move(fixed, effective.indexOf("second"))).toBe(false);
    expect(state.controller.move(first, fixed)).toBe(false);
    expect(state.controller.move(effective.indexOf("second"), effective.indexOf("third"))).toBe(true);
    expect(state.onReorder.mock.calls[0][0].fields[fixed]).toBe(state.fields.value[1]);
    expect(state.onReorder.mock.calls[0][0].fields[4]).toBe(state.fields.value[4]);
    expect(state.controller.move(first, effective.indexOf("second"))).toBe(fixedMode === "edges");
  });

  it("uses effective full indices with fixedOrder and preserves original definition references", async () => {
    const state = await fixture(["a", { name: "leftLater", fixed: "left", fixedOrder: 2 }, "b", { name: "leftFirst", fixed: "left", fixedOrder: 1 }, "c", { name: "rightLater", fixed: "right", fixedOrder: 2 }, { name: "rightFirst", fixed: "right", fixedOrder: 1 }]);
    expect(state.cells().map(cell => cell.id)).toEqual(["_leftFirst", "_leftLater", "_a", "_b", "_c", "_rightLater", "_rightFirst"]);
    const fixed = [1, 3, 5, 6].map(index => state.fields.value[index]);
    const { item, driver } = choose(state, 2);
    aim(state, 4);
    driver.options.onEnd({ item });
    const event = state.onReorder.mock.calls[0][0];
    expect(event).toEqual({ fields: [fixed[1], fixed[0], "b", "c", "a", fixed[2], fixed[3]], order: ["leftFirst", "leftLater", "b", "c", "a", "rightLater", "rightFirst"], oldIndex: 2, newIndex: 4 });
    [1, 0, 5, 6].forEach((index, fixedIndex) => { expect(event.fields[index]).toBe(fixed[fixedIndex]); });
  });

  it("treats repeated equal group labels as separate visible runs", async () => {
    const state = await fixture([{ name: "a", group: "X" }, { name: "hidden", group: "Z", visible: false }, { name: "b", group: "X" }, { name: "c", group: "Y" }, { name: "d", group: "X" }, { name: "e", group: "X" }], { groupBy: "group" });
    expect(state.controller.move(0, 2)).toBe(true);
    expect(state.controller.move(0, 4)).toBe(false);
    expect(state.controller.move(2, 3)).toBe(false);
    expect(state.controller.move(4, 5)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, null, 42, "", "invalid", "left", "right"])("places the owned grip at the requested edge (%s), without redundant DOM moves", async position => {
    const state = await fixture([{ name: "first", title: "<strong>First</strong><em> subtitle</em>" }, "second"], { css: { columnDragPosition: position } });
    const cell = state.cells()[0];
    const button = cell.querySelector("button")!;
    const content = Array.from(cell.childNodes).filter(node => node !== button);
    const expected = position === "right" ? "right" : "left";
    expect(button.getAttribute("data-column-drag-position")).toBe(expected);
    expect(expected === "right" ? cell.lastChild : cell.firstChild).toBe(button);
    const insert = vi.spyOn(cell, "insertBefore");
    const append = vi.spyOn(cell, "appendChild");
    for (let count = 0; count < 3; count++) {
      state.controller.refresh();
      await flushPromises();
    }
    expect(cell.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(1);
    expect(cell.querySelector("button")).toBe(button);
    expect(Array.from(cell.childNodes).filter(node => node !== button)).toEqual(content);
    expect(insert).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it.each([false, true])("reactively repositions the same grip and preserves header children/listeners (declarative=%s)", async declarative => {
    const clicked = vi.fn();
    const state = await fixture([{ name: "first", title: "<strong>First</strong><em> subtitle</em>" }, "second"], { css: { columnDragPosition: "left" }, ...declarative ? { fields: undefined } : {} }, {}, declarative ? [
      { field: "first", header: () => h("strong", { onClick: clicked }, "First") }, { field: "second" }
    ] : []);
    const cell = state.cells()[0];
    const button = cell.querySelector("button")!;
    const content = Array.from(cell.childNodes).filter(node => node !== button);
    if (!declarative) cell.querySelector("strong")!.addEventListener("click", clicked);
    for (const position of ["right", "left", "right", "invalid"]) {
      state.props.value.css.columnDragPosition = position;
      await flushPromises();
      expect(cell.querySelector("button")).toBe(button);
      expect(cell.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(1);
      expect(position === "right" ? cell.lastChild : cell.firstChild).toBe(button);
      expect(Array.from(cell.childNodes).filter(node => node !== button)).toEqual(content);
    }
    cell.querySelector("strong")!.click();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it.each(["left", "right"])("restores %s placement after v-html and header-slot rerenders", async position => {
    const state = await fixture([{ name: "first", title: "First" }, "second"], { css: { columnDragPosition: position } });
    state.fields.value = [{ name: "first", title: '<strong class="new-title">Updated</strong>' }, "second"];
    await flushPromises();
    expect(state.cells()[0].querySelector(".new-title")?.textContent).toBe("Updated");
    const htmlCell = state.cells()[0];
    expect(htmlCell.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(1);
    expect(position === "right" ? htmlCell.lastChild : htmlCell.firstChild).toBe(htmlCell.querySelector("button"));
    state.props.value.fields = undefined;
    state.declarations.value = [{ field: "first", header: () => h("strong", "Slot") }, { field: "second" }];
    await flushPromises();
    state.declarations.value[0].header = () => h("em", "Updated slot");
    await flushPromises();
    expect(state.cells()[0].querySelector("em")?.textContent).toBe("Updated slot");
    for (const cell of state.cells()) {
      const button = cell.querySelector("button")!;
      expect(cell.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(1);
      expect(position === "right" ? cell.lastChild : cell.firstChild).toBe(button);
    }
  });

  it.each(["left", "right"])("DND-GRIP-01 retains all %s grips after child-only sort icon repaints, clearing and keyboard moves", async position => {
    const state = await fixture([
      { name: "name", title: "Campaign", sortField: "name" },
      { name: "clicks", title: "Clicks", sortField: "clicks" },
      { name: "leads", title: "Leads", sortField: "leads" },
      { name: "revenue", title: "Revenue", sortField: "revenue" }
    ], { columnOrder: undefined, unstyled: true, css: {
      columnDragPosition: position,
      columnDragIcon: "demo-column-icon",
      sortableIcon: "demo-sort-neutral",
      ascendingIcon: "demo-sort-asc",
      descendingIcon: "demo-sort-desc"
    } });
    const assertGrips = () => {
      expect(state.wrapper.findAll("thead .vuetable-column-drag-handle")).toHaveLength(4);
      for (const cell of state.cells()) {
        const button = cell.querySelector<HTMLButtonElement>(".vuetable-column-drag-handle")!;
        expect(cell.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(1);
        expect(button.dataset.columnDragPosition).toBe(position);
        expect(position === "right" ? cell.lastChild : cell.firstChild).toBe(button);
        expect(button.querySelector(".demo-column-icon")).not.toBeNull();
        expect(cell.querySelectorAll(".sort-icon")).toHaveLength(1);
        const beforeSort = JSON.stringify(state.table.value.sortOrder);
        button.click();
        expect(JSON.stringify(state.table.value.sortOrder)).toBe(beforeSort);
      }
    };
    assertGrips();
    for (const field of ["name", "clicks"]) {
      const cell = state.wrapper.find(`th.vuetable-th-${field}`);
      for (const direction of ["asc", "desc"]) {
        await cell.trigger("click");
        await flushPromises();
        expect(state.table.value.sortOrder).toEqual([{ field, sortField: field, direction }]);
        expect(cell.find(`.sort-icon.demo-sort-${direction}`).exists()).toBe(true);
        assertGrips();
      }
      state.table.value.clearSortOrder();
      await flushPromises();
      expect(state.table.value.sortOrder).toEqual([]);
      expect(state.wrapper.findAll("thead .sort-icon.demo-sort-neutral")).toHaveLength(4);
      assertGrips();
    }
    const button = state.wrapper.find("th.vuetable-th-clicks .vuetable-column-drag-handle");
    (button.element as HTMLButtonElement).focus();
    await button.trigger("keydown", { key: "ArrowRight", altKey: true });
    await flushPromises();
    expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(["name", "leads", "clicks", "revenue"]);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.table.value.sortOrder).toEqual([]);
    expect(document.activeElement).toBe(state.wrapper.find("th.vuetable-th-clicks .vuetable-column-drag-handle").element);
    assertGrips();
  });

  it.each(["left", "right"])("keeps sorting on headings, not grips, on the %s", async position => {
    const state = await fixture([{ name: "first", sortField: "first" }, { name: "second", sortField: "second" }], { css: { columnDragPosition: position } });
    const cell = state.cells()[0];
    const grip = cell.querySelector<HTMLButtonElement>(".vuetable-column-drag-handle")!;
    expect(cell.querySelector(".vuetable-sort-button")).not.toBe(grip);
    expect(state.table.value.sortOrder).toEqual([]);
    grip.click();
    expect(state.table.value.sortOrder).toEqual([]);
    cell.click();
    await flushPromises();
    expect(state.table.value.sortOrder[0]).toMatchObject({ field: "first", direction: "asc" });
    const before = JSON.stringify(state.table.value.sortOrder);
    cell.querySelector<HTMLButtonElement>(".vuetable-column-drag-handle")!.click();
    expect(JSON.stringify(state.table.value.sortOrder)).toBe(before);
    expect(state.controller.move(0, 1)).toBe(true);
    expect(JSON.stringify(state.table.value.sortOrder)).toBe(before);
    cell.click();
    await flushPromises();
    expect(state.table.value.sortOrder[0].direction).toBe("desc");
  });

  it.each(["left", "right"])("synchronously cancels an active %s grip gesture on placement change", async position => {
    const state = await fixture(undefined, { css: { columnDragPosition: position } });
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 1);
    state.header().appendChild(item);
    state.props.value.css.columnDragPosition = position === "left" ? "right" : "left";
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    driver.options.onEnd({ item });
    await flushPromises();
    driver.options.onChoose({ item });
    driver.options.onStart({ item });
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("rejects a changed placement snapshot even when no reactive refresh runs", async () => {
    const state = await fixture(undefined, { css: { columnDragPosition: "left" } });
    const { item, driver } = choose(state);
    aim(state, 1);
    state.table.value.tableCss.columnDragPosition = "right";
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
  });

  it("rejects crossing a fixed barrier inside a single group", async () => {
    const state = await fixture([{ name: "a", group: "X" }, { name: "b", group: "X", fixed: "left" }, { name: "c", group: "X" }], { fixedMode: "in-place", groupBy: "group" });
    expect(state.controller.move(0, 2)).toBe(false);
  });

  it.each([["a", "a"], ["__handle", "vuetable-field-handle"], [{ name: defineComponent({ render: () => h("th") }) }, "b"], [" ", "b"]].map(fields => [fields]))("rejects ambiguous normalized identities %#", async fields => {
    const state = await fixture(fields);
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value).toBeInstanceOf(Error);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each([false, true])("requires an observer when columnOrder is controlled (declarative=%s)", async declarative => {
    const state = await fixture(["a", "b"], declarative ? { fields: undefined } : {}, { onReorder: undefined }, declarative ? [{ field: "a" }, { field: "b" }] : []);
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value?.message).toMatch(/controlled.*onReorder/i);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.wrapper.findAll(".vuetable-column-drag-handle")).toHaveLength(0);
  });

  it("persists uncontrolled declarative order before notifying without changing declarations", async () => {
    const state = await fixture([], { fields: undefined, columnOrder: undefined, data: [{ id: 1, a: "Ada", b: "Grace" }] }, {}, [
      { field: "a", header: () => h("strong", { class: "uncontrolled-header" }, "A slot"), cell: ({ row }: any) => h("b", { class: "uncontrolled-cell" }, row.a) },
      { field: "b" }
    ]);
    const original = Array.from(state.header().childNodes);
    const markers = state.declarations.value.slice();
    state.onReorder.mockImplementation(event => {
      expect(Array.from(state.header().childNodes)).toEqual(original);
      expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(["b", "a"]);
      expect(event.order).toEqual(["b", "a"]);
    });
    const { item, driver } = choose(state);
    aim(state, 1);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.cells().map(cell => cell.id)).toEqual(["_b", "_a"]);
    state.props.value = { ...state.props.value, rowClass: "unrelated-render" };
    await flushPromises();
    expect(state.cells().map(cell => cell.id)).toEqual(["_b", "_a"]);
    expect(state.declarations.value).toEqual(markers);
    expect(state.wrapper.find(".uncontrolled-header").text()).toBe("A slot");
    expect(state.wrapper.find(".uncontrolled-cell").text()).toBe("Ada");
    expect(state.wrapper.emitted("update:fields")).toBeUndefined();
  });

  it("supports default options with an uncontrolled real declarative table", async () => {
    const table = ref<any>(null);
    const revision = ref(0);
    let controller: ReturnType<typeof useColumnDrag>;
    const wrapper = mount(defineComponent({
      setup () {
        controller = useColumnDrag(table);
        return () => h(Vuetable, { ref: table, apiMode: false, data: [], class: `revision-${revision.value}` }, {
          default: () => [h(VuetableColumn, { field: "a" }), h(VuetableColumn, { field: "b" })]
        });
      }
    }));
    await flushPromises();
    expect(controller!.ready.value).toBe(true);
    expect(controller!.move(0, 1)).toBe(true);
    await flushPromises();
    revision.value++;
    await flushPromises();
    expect(wrapper.findAll("thead th").map(cell => cell.attributes("id"))).toEqual(["_b", "_a"]);
    expect(table.value.$props.fields).toBeUndefined();
    expect(wrapper.emitted("update:fields")).toBeUndefined();
  });

  it("keeps uncontrolled explicit source definitions immutable without an observer", async () => {
    const state = await fixture([{ name: "a" }, { name: "hidden", visible: false }, { name: "b" }], { columnOrder: undefined }, { onReorder: undefined });
    const original = state.fields.value.slice();
    expect(state.controller.move(0, 2)).toBe(true);
    await flushPromises();
    expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(["b", "hidden", "a"]);
    expect(state.fields.value).toEqual(original);
    original.forEach((field, index) => { expect(state.fields.value[index]).toBe(field); });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("reorders through native keyboard handles and keeps identity focus without an observer", async () => {
    const state = await fixture(["a", "b", "c"], { columnOrder: undefined }, { onReorder: undefined });
    const button = state.cells()[0].querySelector("button")!;
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    await flushPromises();
    expect(state.cells().map(cell => cell.id)).toEqual(["_b", "_a", "_c"]);
    expect(document.activeElement).toBe(state.cells()[1].querySelector("button"));
    expect(state.fields.value).toEqual(["a", "b", "c"]);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.controller.ready.value).toBe(true);
  });

  it("refuses an uncontrolled move without notifying when the core setter rejects it", async () => {
    const state = await fixture(undefined, { columnOrder: undefined });
    const setOrder = vi.fn(() => false);
    state.table.value.setColumnOrder = setOrder;
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 2);
    driver.options.onEnd({ item });
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(setOrder).toHaveBeenCalledWith(["second", "third", "first"]);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.fields.value).toEqual(["first", "second", "third"]);
  });

  it("does not call the internal setter for controlled proposals or mutate a rejected order", async () => {
    const state = await fixture();
    const setter = vi.spyOn(state.table.value, "setColumnOrder");
    expect(state.controller.move(0, 1)).toBe(true);
    await flushPromises();
    expect(setter).not.toHaveBeenCalled();
    expect(state.cells().map(cell => cell.id)).toEqual(["_first", "_second", "_third"]);
    expect(state.props.value.columnOrder).toEqual([]);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("accepts controlled declarative order without replacing declarations or losing scoped slots", async () => {
    const state = await fixture([], { fields: undefined, columnOrder: [], data: [{ id: 1, a: "Ada", b: "Grace", c: "Lin" }] }, {}, [
      { field: "a", label: "First", header: () => h("strong", { class: "a-header" }, "A slot"), cell: ({ row }: any) => h("b", { class: "a-cell" }, row.a) },
      { field: "hidden", visible: false },
      { field: "b", label: "Second", cell: ({ row }: any) => h("b", { class: "b-cell" }, row.b) },
      { field: "c", label: "Third" }
    ]);
    expect(state.controller.ready.value).toBe(true);
    const original = Array.from(state.header().childNodes);
    const fields = state.table.value.tableFields.slice();
    const markers = state.declarations.value.slice();
    state.onReorder.mockImplementation(event => {
      expect(Array.from(state.header().childNodes)).toEqual(original);
      expect(event).toEqual({ fields: [fields[2], fields[1], fields[3], fields[0]], order: ["b", "hidden", "c", "a"], oldIndex: 0, newIndex: 3 });
      event.fields.forEach((field: unknown, index: number) => { expect(field).toBe([fields[2], fields[1], fields[3], fields[0]][index]); });
      state.props.value.columnOrder = event.order;
    });
    const { item, driver } = choose(state);
    aim(state, 2);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.cells().map(cell => cell.id)).toEqual(["_b", "_c", "_a"]);
    expect(state.declarations.value).toEqual(markers);
    markers.forEach((marker, index) => { expect(state.declarations.value[index]).toBe(marker); });
    expect(state.wrapper.find(".a-header").text()).toBe("A slot");
    expect(state.wrapper.find(".a-cell").text()).toBe("Ada");
    expect(state.wrapper.find(".b-cell").text()).toBe("Grace");
    expect(state.wrapper.findAll("tbody tr[item-index] td").map(cell => cell.text())).toEqual(["Grace", "Lin", "Ada"]);
  });

  it("preserves bound declarative order and slots when an owner rejects keyboard movement", async () => {
    const state = await fixture([], { fields: undefined, columnOrder: [], data: [{ id: 1, a: "Ada", b: "Grace" }] }, {}, [
      { field: "a", header: () => h("strong", { class: "header-slot" }, "A"), cell: ({ row }: any) => h("b", row.a) },
      { field: "b" }
    ]);
    expect(state.controller.ready.value).toBe(true);
    const button = state.cells()[0].querySelector("button")!;
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["b", "a"]);
    expect(state.props.value.columnOrder).toEqual([]);
    expect(state.cells().map(cell => cell.id)).toEqual(["_a", "_b"]);
    expect(document.activeElement).toBe(state.cells()[0].querySelector("button"));
    expect(state.wrapper.find(".header-slot").text()).toBe("A");
    expect(state.wrapper.find("tbody tr[item-index] td").text()).toBe("Ada");
  });

  it("respects a bound effective order for explicit fields without mutating its natural source", async () => {
    const first = { name: "a", title: "A" };
    const state = await fixture([first, { name: "b", title: "B" }, { name: "hidden", visible: false }, { name: "c", title: "C" }], { columnOrder: ["c", "hidden", "a", "b"] });
    state.onReorder.mockImplementation(event => { state.props.value.columnOrder = event.order; });
    expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(["c", "hidden", "a", "b"]);
    expect(state.controller.move(0, 3)).toBe(true);
    const event = state.onReorder.mock.calls[0][0];
    expect(event.order).toEqual(["a", "hidden", "b", "c"]);
    expect(event.fields).toEqual([state.fields.value[0], state.fields.value[2], state.fields.value[1], state.fields.value[3]]);
    expect(event.fields[0]).toBe(state.fields.value[0]);
    expect(event.oldIndex).toBe(0);
    expect(event.newIndex).toBe(3);
    await flushPromises();
    expect(state.cells().map(cell => cell.id)).toEqual(["_a", "_b", "_c"]);
    expect(state.fields.value.map(field => (field as any).name)).toEqual(["a", "b", "hidden", "c"]);
  });

  it.each(["order", "declarations", "group", "header", "cell"])("cancels a declarative pointer transaction on %s replacement", async change => {
    const state = await fixture([], { fields: undefined, columnOrder: [], groupBy: "group" }, {}, [
      { field: "a", group: "X", header: () => h("strong", "A") },
      { field: "b", group: "X" },
      { field: "c", group: "X" }
    ]);
    expect(state.controller.ready.value).toBe(true);
    const { item, driver } = choose(state);
    state.header().appendChild(item);
    if (change === "order") state.props.value.columnOrder = ["b", "a", "c"];
    if (change === "declarations") state.declarations.value = state.declarations.value.slice().reverse();
    if (change === "group") state.declarations.value[0].group = "Y";
    if (change === "header") state.declarations.value[0].header = () => h("strong", "Changed");
    if (change === "cell") state.declarations.value[0].cell = () => h("em", "Changed");
    await flushPromises();
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.controller.ready.value).toBe(true);
  });

  it("rejects a stale owner callback identity after restoring a pointer transaction", async () => {
    const state = await fixture();
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 2);
    const replacement = vi.fn();
    state.configuration.onReorder = replacement;
    driver.options.onEnd({ item });
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(replacement).not.toHaveBeenCalled();
  });

  it("revalidates original metadata after synchronous DOM rollback before invoking the owner", async () => {
    const state = await fixture([{ name: "a", title: "A" }, { name: "b", title: "B" }]);
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 1);
    const anchor = original.at(-1)!;
    expect(state.cells()).not.toContain(anchor);
    state.header().insertBefore(anchor, original[0]);
    const insert = state.header().insertBefore.bind(state.header());
    const restoreHook = vi.spyOn(state.header(), "insertBefore").mockImplementation((node, reference) => {
      (toRaw(state.fields.value[0]) as any).title = "Changed during rollback";
      return insert(node, reference) as any;
    });
    driver.options.onEnd({ item });
    expect(restoreHook).toHaveBeenCalled();
    restoreHook.mockRestore();
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("cancels when an original formatter callback changes without reactive notification", async () => {
    const state = await fixture([{ name: "a", formatter: () => "First" }, { name: "b" }]);
    const { item, driver } = choose(state);
    aim(state, 1);
    (toRaw(state.fields.value[0]) as any).formatter = () => "Replacement";
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.cells().map(cell => cell.id)).toEqual(["_a", "_b"]);
  });

  it("passes original definitions with effective full indices to canDrag", async () => {
    const canDrag = vi.fn((_field: ColumnDragField, index: number) => index !== 3);
    const state = await fixture(["a", { name: "pinned", fixed: "left" }, { name: "hidden", visible: false }, "b", "c"], { columnOrder: ["pinned", "c", "hidden", "a", "b"] }, { canDrag });
    expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(["pinned", "c", "hidden", "a", "b"]);
    expect(canDrag).toHaveBeenCalledWith(state.fields.value[0], 3);
    expect(state.controller.move(3, 4)).toBe(false);
    expect(state.controller.move(1, 4)).toBe(true);
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["pinned", "a", "hidden", "b", "c"]);
  });

  it.each(["edges", "in-place"])("keeps declarative fixed/group barriers and hidden effective slots in %s mode", async fixedMode => {
    const state = await fixture([], { fields: undefined, columnOrder: [], groupBy: "group", fixedMode }, {}, [
      { field: "a", group: "X" },
      { field: "hidden", group: "Y", visible: false },
      { field: "b", group: "X" },
      { field: "pinned", group: "X", fixed: "left" },
      { field: "c", group: "X" },
      { field: "d", group: "Y" },
      { field: "e", group: "X" }
    ]);
    const effective = state.table.value.tableFields.map((field: any) => field.name);
    const first = effective.indexOf("a");
    const second = effective.indexOf("b");
    const hidden = effective.indexOf("hidden");
    expect(state.controller.move(first, second)).toBe(true);
    const event = state.onReorder.mock.calls[0][0];
    expect(event.order[hidden]).toBe("hidden");
    expect(event.order[effective.indexOf("pinned")]).toBe("pinned");
    expect(state.controller.move(second, effective.indexOf("c"))).toBe(fixedMode === "edges");
    expect(state.controller.move(first, effective.indexOf("e"))).toBe(false);
    expect(state.controller.move(first, effective.indexOf("pinned"))).toBe(false);
  });

  it("uses the fixed-header leaf and excludes its gutter", async () => {
    const state = await fixture(["a", "b"], { tableHeight: "200px" });
    state.table.value.scrollVisible = true;
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(state.header().closest(".vuetable-head-wrapper")).not.toBeNull();
    expect(state.header().querySelector(".vuetable-th-gutter button")).toBeNull();
    expect(state.controller.move(0, 1)).toBe(true);
  });

  it("rejects spanning, extra, and custom row headers", async () => {
    const state = await fixture();
    state.cells()[0].setAttribute("colspan", "2");
    state.controller.refresh();
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    state.cells()[0].removeAttribute("colspan");
    const extra = document.createElement("th");
    state.header().appendChild(extra);
    state.controller.refresh();
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
    extra.remove();
    state.props.value = { headerRows: ["CustomHeader"] };
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
  });

  it("rejects stale cell ordering instead of guessing its field mapping", async () => {
    const state = await fixture();
    state.header().appendChild(state.cells()[0]);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("rejects nested custom table header markup", async () => {
    const state = await fixture();
    const customTable = document.createElement("table");
    customTable.innerHTML = "<thead><tr><th>Nested</th></tr></thead>";
    state.cells()[0].appendChild(customTable);
    state.controller.refresh();
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
  });

  it("rejects group-crossing pointer drops and restores unchanged group rows", async () => {
    const state = await fixture([{ name: "a", group: "X" }, { name: "b", group: "X" }, { name: "c", group: "Y" }], { groupBy: "group" });
    const group = state.wrapper.find(".vuetable-header-groups").element;
    const groupNodes = Array.from(group.childNodes);
    const original = Array.from(state.header().childNodes);
    const related = state.cells()[2];
    const { item, driver } = choose(state);
    expect(driver.options.onMove({ dragged: item, related })).toBe(false);
    state.header().appendChild(item);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(Array.from(group.childNodes)).toEqual(groupNodes);
  });

  it("DND02 rolls back and reports a pointer callback rejection without escaping the driver", async () => {
    const state = await fixture();
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 2);
    state.onReorder.mockImplementation(() => { throw new Error("owner refused"); });
    expect(() => driver.options.onEnd({ item })).not.toThrow();
    expect(state.controller.error.value?.message).toBe("owner refused");
    expect(Array.from(state.header().childNodes)).toEqual(original);
    expect(state.fields.value).toEqual(["first", "second", "third"]);
  });

  it("keeps late predicate failures inside release cleanup and permits recovery", async () => {
    let reject = false;
    const state = await fixture(undefined, {}, { canDrag: () => { if (reject) throw new Error("predicate failed"); return true; } });
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    aim(state, 2);
    reject = true;
    expect(() => driver.options.onEnd({ item })).not.toThrow();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.controller.error.value?.message).toBe("predicate failed");
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    expect(Array.from(state.header().childNodes)).toEqual(original);
    reject = false;
    await flushPromises();
    const next = choose(state);
    aim(state, 2);
    next.driver.options.onEnd({ item: next.item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("accepts pointer moves with complete effective indices and retains focused field identity", async () => {
    const state = await fixture(["first", { name: "hidden", visible: false }, "second", "third"]);
    state.onReorder.mockImplementation(event => { state.props.value.columnOrder = event.order; });
    state.cells()[0].querySelector("button")!.focus();
    const { item, driver } = choose(state);
    aim(state, 2);
    driver.options.onEnd({ item });
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledWith({ fields: ["second", state.fields.value[1], "third", "first"], order: ["second", "hidden", "third", "first"], oldIndex: 0, newIndex: 3 });
    expect(document.activeElement).toBe(state.cells()[2].querySelector("button"));
  });

  it("does not bind a driver when disabled at mount or unmounted before its first bind", async () => {
    const disabled = await fixture(undefined, {}, { disabled: true });
    expect(disabled.controller.ready.value).toBe(false);
    expect(disabled.wrapper.findAll(".vuetable-column-drag-handle")).toHaveLength(3);
    expect(disabled.wrapper.findAll(".vuetable-column-drag-handle").every(button => (button.element as HTMLButtonElement).disabled)).toBe(true);
    expect(drivers.instances).toHaveLength(0);
    const table = ref<any>(null);
    const onReorder = vi.fn();
    let controller: ReturnType<typeof useColumnDrag>;
    const wrapper = mount(defineComponent({
      setup () {
        controller = useColumnDrag(table, { onReorder });
        return () => h(Vuetable, { ref: table, fields: ["a", "b"], apiMode: false, data: [] });
      }
    }));
    wrapper.unmount();
    await flushPromises();
    expect(drivers.instances).toHaveLength(0);
    expect(controller!.ready.value).toBe(false);
  });

  it("leaves sorting unchanged, suppresses handle sorting clicks, and retains accepted focus identity", async () => {
    const state = await fixture([{ name: "first", sortField: "first" }, { name: "second", sortField: "second" }], { sortOrder: [{ field: "first", direction: "asc" }] });
    const before = JSON.stringify(state.table.value.order);
    const button = state.cells()[0].querySelector("button")!;
    button.click();
    expect(JSON.stringify(state.table.value.order)).toBe(before);
    state.onReorder.mockImplementation(event => { state.props.value.columnOrder = event.order; });
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    await flushPromises();
    expect(state.table.value.tableFields[1].name).toBe("first");
    expect(state.fields.value[0]).toEqual({ name: "first", sortField: "first" });
    expect(document.activeElement).toBe(state.cells()[1].querySelector("button"));
    expect(JSON.stringify(state.table.value.order)).toBe(before);
  });

  it("restores focus to unchanged identity when the owner rejects keyboard movement", async () => {
    const state = await fixture();
    const button = state.cells()[0].querySelector("button")!;
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    await flushPromises();
    expect(document.activeElement).toBe(state.cells()[0].querySelector("button"));
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("does not notify for blocked, invalid or no-op moves", async () => {
    const state = await fixture(undefined, {}, { canDrag: (_field, index) => index !== 1 });
    expect(state.controller.move(1, 0)).toBe(false);
    expect(state.controller.move(0, 0)).toBe(false);
    expect(state.controller.move(-1, 1)).toBe(false);
    expect(state.controller.move(0, 0.5)).toBe(false);
    const { item, driver } = choose(state);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["disabled", "loading", "source", "group", "fixed", "sort", "ref"])("cancels a pointer snapshot synchronously on %s changes", async change => {
    const state = await fixture([{ name: "a", group: "X" }, { name: "b", group: "X" }, { name: "c", group: "X" }], { groupBy: "group" });
    const original = Array.from(state.header().childNodes);
    const { item, driver } = choose(state);
    state.header().appendChild(item);
    if (change === "disabled") state.disabled.value = true;
    if (change === "loading") state.loading.value = true;
    if (change === "source") state.fields.value.reverse();
    if (change === "group") (state.fields.value[0] as any).group = "Y";
    if (change === "fixed") (state.fields.value[0] as any).fixed = "left";
    if (change === "sort") state.table.value.order = [{ field: "a", direction: "desc" }];
    if (change === "ref") state.table.value = null;
    expect(Array.from(original[0].parentNode!.childNodes)).toEqual(original);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
  });

  it("restores a cancelled header, rejects late callbacks, and excludes row pointer drags", async () => {
    const state = await fixture();
    const original = Array.from(state.header().childNodes);
    const start = vi.fn();
    state.table.value.$el.addEventListener("vuetable-dnd-start", start);
    const { item, driver } = choose(state);
    expect(start.mock.calls[0][0].detail.kind).toBe("column");
    state.header().appendChild(item);
    state.table.value.$el.dispatchEvent(new CustomEvent("vuetable-dnd-start", { detail: { kind: "row" } }));
    expect(Array.from(state.header().childNodes)).toEqual(original);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("cancels a replaced source before Vue patches the chosen header", async () => {
    const state = await fixture();
    const { item, driver } = choose(state);
    state.header().appendChild(item);
    state.fields.value = ["third", "second", "first"];
    await flushPromises();
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.cells().map(cell => cell.id)).toEqual(["_third", "_second", "_first"]);
    expect(state.controller.ready.value).toBe(true);
  });

  it("cleans handles/listeners/drivers on replacement and unmount, ignoring pending binds", async () => {
    const state = await fixture();
    const oldRoot = state.table.value.$el;
    const driver = state.driver();
    state.key.value++;
    await flushPromises();
    expect(driver.destroy).toHaveBeenCalled();
    expect(oldRoot.querySelector(".vuetable-column-drag-handle")).toBeNull();
    const finalDriver = state.driver();
    state.controller.refresh();
    state.wrapper.unmount();
    await nextTick();
    await flushPromises();
    expect(finalDriver.destroy).toHaveBeenCalled();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(document.querySelector(".vuetable-column-drag-handle")).toBeNull();
  });
});
