import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, onBeforeUpdate, ref, toRaw } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vuetable, VuetableColumn } from "vuetable-next/vue3";
import { VuetableDraggable, useRowDrag, useColumnDrag } from "../src/dnd";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  options: any;

  destroy = vi.fn();

  option = vi.fn();

  constructor (body: HTMLElement, options: any) {
    this.options = options;
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });

const records = () => [{ id: 1, name: "Ada" }, { id: 2, name: "Grace" }, { id: 3, name: "Lin" }];
const mainRows = (body: Element) => Array.from(body.children).filter(row => row.matches("tr[item-index]"));

async function fixture (extra: Record<string, any> = {}, options: Record<string, any> = {}) {
  const props = ref(extra);
  const rows = ref(records());
  const table = ref<any>(null);
  const onReorder = vi.fn();
  const disabled = ref(false);
  const loading = ref(false);
  const beforePatches: Element[][] = [];
  let controller: ReturnType<typeof useRowDrag>;
  const wrapper = mount(defineComponent({
    setup () {
      controller = useRowDrag(table, { onReorder, disabled, loading, ...options });
      onBeforeUpdate(() => { if (table.value) beforePatches.push(mainRows(table.value.$el.querySelector("tbody"))); });
      return () => h(Vuetable, { ref: table, fields: ["__handle", "__checkbox", "name"], apiMode: false, data: rows.value, ...props.value });
    }
  }), { attachTo: document.body });
  await flushPromises();
  const body = wrapper.find("tbody").element;
  return { wrapper, rows, props, table, onReorder, disabled, loading, beforePatches, controller: controller!, body, driver: drivers.instances.at(-1) };
}

function choose (state: Awaited<ReturnType<typeof fixture>>, index = 0) {
  vi.spyOn(state.body, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300, top: 0, bottom: 120 } as DOMRect);
  mainRows(state.body).forEach((row, position) => {
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300, top: position * 40, bottom: (position + 1) * 40 } as DOMRect);
  });
  const item = mainRows(state.body)[index];
  state.driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: 100, clientY: index * 40 + 10 }) });
  state.driver.options.onStart({ item });
  return item;
}

function aim (state: Awaited<ReturnType<typeof fixture>>, index: number, after = true) {
  const target = mainRows(state.body)[index];
  const point = { bubbles: true, clientX: 100, clientY: index * 40 + (after ? 30 : 10) };
  target.dispatchEvent(new MouseEvent("mousemove", point));
  target.dispatchEvent(new MouseEvent("mouseup", point));
}

describe("optional controlled row dragging", () => {
  it("adopts the existing handleIcon nodes and restores the same nodes with their listeners", async () => {
    const state = await fixture({ css: { handleIcon: "app-row-grip" } });
    const button = state.wrapper.find(".vuetable-drag-handle").element;
    const icon = button.querySelector("i.app-row-grip")!;
    expect(icon).not.toBeNull();
    expect(button.textContent).not.toContain("⠿");
    const clicked = vi.fn();
    icon.addEventListener("custom-icon-event", clicked);
    const cell = button.parentElement!;
    state.disabled.value = true;
    await flushPromises();
    expect(cell.querySelector("i.app-row-grip")).toBe(icon);
    state.disabled.value = false;
    await flushPromises();
    expect(cell.querySelector("button > [data-vuetable-handle-icon] > i.app-row-grip")).toBe(icon);
    icon.dispatchEvent(new Event("custom-icon-event"));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("preserves trusted custom SVG row icons and replaces them reactively without reviving stale nodes", async () => {
    const renderer = vi.fn(() => '<svg class="row-custom-svg"><path d="M0 0h8"/></svg>');
    const state = await fixture({ unstyled: true, css: { handleIcon: "app-row", renderIcon: renderer } });
    expect(renderer).toHaveBeenCalledWith(["handle-icon", "app-row"], "");
    const oldIcon = state.wrapper.find(".vuetable-drag-handle .row-custom-svg").element;
    state.props.value.css = { handleIcon: "new-row", renderIcon: () => '<svg class="row-updated-svg"></svg>' };
    await flushPromises();
    expect(state.wrapper.findAll(".vuetable-drag-handle .row-updated-svg")).toHaveLength(3);
    expect(state.wrapper.find(".row-custom-svg").exists()).toBe(false);
    expect(oldIcon.isConnected).toBe(false);
    expect(state.wrapper.findAll(".vuetable-drag-handle")).toHaveLength(3);
    state.disabled.value = true;
    await flushPromises();
    expect(state.wrapper.findAll("td > [data-vuetable-handle-icon] > .row-updated-svg")).toHaveLength(3);
    expect(state.wrapper.find(".row-custom-svg").exists()).toBe(false);
  });

  it.each([{}, { renderIcon: () => " <!-- no icon --> " }])("uses a row fallback glyph only without meaningful original content: %s", async css => {
    const state = await fixture({ unstyled: true, css });
    expect(state.wrapper.find(".vuetable-drag-handle").text()).toBe("⠿");
  });

  it("does not steal original icon nodes moved elsewhere or overwrite replacement cell content on cleanup", async () => {
    const state = await fixture({ css: { handleIcon: "app-row" } });
    const buttons = state.wrapper.findAll(".vuetable-drag-handle");
    const icon = buttons[0].element.querySelector("i")!;
    expect(icon).not.toBeNull();
    const external = document.createElement("div");
    external.appendChild(icon);
    const firstCell = buttons[0].element.parentElement!;
    const secondCell = buttons[1].element.parentElement!;
    secondCell.innerHTML = '<svg class="app-replacement"></svg>';
    const replacement = secondCell.firstChild;
    state.disabled.value = true;
    await flushPromises();
    expect(external.firstChild).toBe(icon);
    expect(firstCell.querySelector("i")).toBeNull();
    expect(secondCell.firstChild).toBe(replacement);
    expect(secondCell.childNodes).toHaveLength(1);
  });

  it.each([[0, 0, true, 1], [0, 1, false, 1], [0, 1, true, 2], [0, 2, true, 2], [2, 0, false, 0], [2, 1, false, 1], [2, 1, true, 1]])("uses translated row edges from %s over %s (after=%s) to %s without pre-drop movement", async (source, target, after, expected) => {
    const state = await fixture();
    const original = Array.from(state.body.childNodes);
    const item = choose(state, source as number);
    aim(state, target as number, after as boolean);
    expect(Array.from(state.body.childNodes)).toEqual(original);
    expect(state.onReorder).not.toHaveBeenCalled();
    state.driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(source === expected ? 0 : 1);
    if (source !== expected) expect(state.onReorder.mock.calls[0][0].newIndex).toBe(expected);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
  });

  it.each(["mousemove", "pointermove", "touchmove", "dragover"])("tracks %s continuously, including adjacent cells, and clears an outside release", async type => {
    const state = await fixture();
    const item = choose(state);
    const target = mainRows(state.body)[1];
    const event = new MouseEvent(type, { bubbles: true, clientX: 100, clientY: 70 });
    if (type === "touchmove") Object.defineProperty(event, "touches", { value: [{ clientX: 100, clientY: 70 }] });
    target.dispatchEvent(event);
    const marker = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(marker.style.display).toBe("block");
    expect(marker.style.position).toBe("fixed");
    expect(marker.style.top).toBe("120px");
    expect(item.classList.contains("vuetable-dnd-source")).toBe(true);
    expect(state.onReorder).not.toHaveBeenCalled();
    document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 600, clientY: 400 }));
    expect(marker.style.display).toBe("none");
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(item.classList.contains("vuetable-dnd-source")).toBe(false);
  });

  it.each(["Escape", "touchcancel", "blur"])("cancels %s and permits the next gesture", async action => {
    const state = await fixture();
    const item = mainRows(state.body)[0] as HTMLElement;
    item.style.setProperty("outline", "1px dotted red", "important");
    choose(state);
    aim(state, 2);
    if (action === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    else if (action === "blur") window.dispatchEvent(new Event("blur"));
    else document.dispatchEvent(new Event(action));
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(item.style.getPropertyValue("outline")).toBe("1px dotted red");
    expect(item.style.getPropertyPriority("outline")).toBe("important");
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    await flushPromises();
    state.driver = drivers.instances.at(-1);
    choose(state);
    aim(state, 2);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("rejects nested-table release even when coordinates overlap a valid row", async () => {
    const state = await fixture();
    const nested = document.createElement("table");
    nested.innerHTML = "<tbody><tr><td>nested</td></tr></tbody>";
    mainRows(state.body)[2].firstElementChild!.appendChild(nested);
    const item = choose(state);
    aim(state, 1);
    nested.querySelector("td")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 100, clientY: 110 }));
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("revalidates row identity after defensive restoration before invoking the owner", async () => {
    const state = await fixture();
    const item = choose(state);
    aim(state, 2);
    const marker = document.querySelector(".vuetable-dnd-insertion-marker")!;
    const cleanup = vi.spyOn(marker, "remove").mockImplementation(() => {
      marker.parentNode?.removeChild(marker);
      toRaw(state.rows.value[0]).id = 9;
    });
    expect(state.rows.value[0].id).toBe(1);
    state.driver.options.onEnd({ item });
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(state.rows.value[0].id).toBe(9);
    expect(state.driver.destroy).not.toHaveBeenCalled();
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("works on an ordinary root table and rolls all nodes/styles back before notifying", async () => {
    const state = await fixture();
    const comment = document.createComment("Vue anchor");
    const detail = document.createElement("tr");
    detail.style.display = "table-row";
    state.body.insertBefore(comment, mainRows(state.body)[1]);
    state.body.insertBefore(detail, mainRows(state.body)[1]);
    const original = Array.from(state.body.childNodes);
    state.onReorder.mockImplementation(event => {
      expect(Array.from(state.body.childNodes)).toEqual(original);
      expect(detail.style.display).toBe("table-row");
      expect(event.rows).not.toBe(state.rows.value);
      expect(event.rows[2]).toBe(state.rows.value[0]);
    });
    const item = choose(state);
    expect(detail.style.display).toBe("table-row");
    expect(state.driver.options.sort).toBe(false);
    aim(state, 2);
    expect(Array.from(state.body.childNodes)).toEqual(original);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledWith({ rows: [state.rows.value[1], state.rows.value[2], state.rows.value[0]], row: state.rows.value[0], id: 1, oldIndex: 0, newIndex: 2 });
    await nextTick();
    expect(Array.from(state.body.childNodes)).toEqual(original);
    expect(state.rows.value.map(row => row.id)).toEqual([1, 2, 3]);
  });

  it("does not notify for a no-op, explicit cancellation, or late callbacks", async () => {
    const state = await fixture();
    let item = choose(state);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    item = choose(state);
    state.body.appendChild(item);
    state.controller.cancel();
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(mainRows(state.body).map(row => row.getAttribute("item-index"))).toEqual(["0", "1", "2"]);
  });

  it.each([undefined, null, NaN, Infinity, {}, true])("rejects invalid ID %s", async id => {
    const state = await fixture();
    state.rows.value[1].id = id as any;
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("rejects duplicate IDs but distinguishes numeric and string IDs", async () => {
    const state = await fixture();
    state.rows.value[1].id = 1;
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
    state.rows.value[1].id = "1" as any;
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(true);
  });

  it.each(["disabled", "loading", "rows", "identity", "order", "page", "details", "revision", "tableData"]) ("synchronously cancels when %s changes", async context => {
    const state = await fixture();
    const item = choose(state);
    state.body.appendChild(item);
    if (context === "disabled") state.disabled.value = true;
    if (context === "loading") state.loading.value = true;
    if (context === "rows") state.rows.value = records();
    if (context === "identity") state.rows.value[0].name = "Changed";
    if (context === "order") state.table.value.order.push({ field: "name", direction: "asc" });
    if (context === "page") state.table.value.currentPage++;
    if (context === "details") state.table.value.visibleDetailRows.push(1);
    if (context === "revision") state.table.value.bodyRevision++;
    if (context === "tableData") state.table.value.tableData = records();
    if (context === "rows") {
      await nextTick();
      expect(state.beforePatches.at(-1)?.[0]).toBe(item);
    } else expect(mainRows(state.body)[0]).toBe(item);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
  });

  it.each([{ apiMode: true, loadOnStart: false }, { dataManager: () => records() }, { sortOrder: [{ field: "name", direction: "asc" }] }])("rejects unsupported table context %s", async props => {
    const state = await fixture(props);
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
  });

  it("rejects transformed displayed order and out-of-range moves", async () => {
    const state = await fixture();
    state.table.value.tableData = [...state.rows.value].reverse();
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.controller.move(-1, 2)).toBe(false);
    expect(state.controller.move(0, 9)).toBe(false);
  });

  it("DND03 permits aligned rows after public clearSortOrder clears the effective order", async () => {
    const state = await fixture({ sortOrder: [{ field: "name", direction: "asc" }] });
    expect(state.controller.ready.value).toBe(false);
    state.table.value.clearSortOrder();
    await flushPromises();
    expect(state.table.value.$props.sortOrder).toHaveLength(1);
    expect(state.table.value.order).toEqual([]);
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    state.table.value.tableData = [...state.rows.value].reverse();
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
  });

  it("keeps frozen caller arrays and record identities untouched", async () => {
    const state = await fixture();
    state.rows.value = Object.freeze(records()) as any;
    await flushPromises();
    const original = state.rows.value;
    expect(state.controller.move(2, 0)).toBe(true);
    const event = state.onReorder.mock.calls[0][0];
    expect(event.rows).not.toBe(original);
    expect(event.row).toBe(original[2]);
    expect(original.map(row => row.id)).toEqual([1, 2, 3]);
    expect(event.rows.map((row: any) => row.id)).toEqual([3, 1, 2]);
  });

  it("accepts finite numeric and empty string IDs and custom trackBy", async () => {
    const state = await fixture({ trackBy: "name" });
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder.mock.calls[0][0].id).toBe("Ada");
    state.rows.value[0].name = "";
    state.rows.value[1].name = 0 as any;
    state.rows.value[2].name = -1.5 as any;
    await flushPromises();
    expect(state.controller.move(0, 2)).toBe(true);
    expect(state.onReorder.mock.calls[1][0].id).toBe("");
  });

  it("never reorders empty arrays and restores ready state after disabled/loading", async () => {
    const state = await fixture();
    state.disabled.value = true;
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    expect(state.wrapper.find("button").exists()).toBe(false);
    state.disabled.value = false;
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    state.loading.value = true;
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
    state.loading.value = false;
    state.rows.value = [];
    await flushPromises();
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("reactive canDrag changes cancel before DOM patch", async () => {
    const allowed = ref(true);
    const state = await fixture({}, { canDrag: () => allowed.value });
    const item = choose(state);
    state.body.appendChild(item);
    allowed.value = false;
    expect(mainRows(state.body)[0]).toBe(item);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
    expect(state.wrapper.find("button").attributes("disabled")).toBeDefined();
  });

  it("rejects unrelated DOM row permutations rather than committing a guessed move", async () => {
    const state = await fixture();
    const original = Array.from(state.body.childNodes);
    const item = choose(state);
    const rows = mainRows(state.body);
    state.body.prepend(rows[2]);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(Array.from(state.body.childNodes)).toEqual(original);
  });

  it("canDrag only restricts pickup; other rows may move past it", async () => {
    const state = await fixture({}, { canDrag: (row: any) => row.id !== 2 });
    expect(state.controller.move(1, 0)).toBe(false);
    expect(state.controller.move(0, 2)).toBe(true);
    expect(state.onReorder.mock.calls[0][0].rows.map((row: any) => row.id)).toEqual([2, 3, 1]);
  });

  it("decorates handles with keyboard controls, prevents cell clicks, and preserves selection/details", async () => {
    const state = await fixture({ detailRowComponent: defineComponent({ render: () => h("span", "detail") }) });
    state.table.value.selectId(1);
    state.table.value.showDetailRow(1);
    await flushPromises();
    const button = state.wrapper.find("td.vuetable-td-component-handle button");
    expect(button.attributes("aria-label")).toContain("reorder");
    await button.trigger("click");
    expect(state.wrapper.findComponent(Vuetable).emitted("vuetable:row-clicked")).toBeUndefined();
    state.onReorder.mockImplementation(event => { state.rows.value = event.rows; });
    await button.trigger("keydown", { key: "ArrowDown", altKey: true });
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([2, 1, 3]);
    expect(state.table.value.isSelectedRow(1)).toBe(true);
    expect(state.table.value.isVisibleDetailRow(1)).toBe(true);
    expect(document.activeElement?.closest("tr")?.getAttribute("item-index")).toBe("1");
    expect(state.wrapper.find('[aria-live="polite"]').text()).toContain("2");
  });

  it("ignores nested table rows and tears down its driver/decorations", async () => {
    const state = await fixture();
    const nested = document.createElement("table");
    nested.innerHTML = '<tbody><tr item-index="0"><td class="vuetable-td-component-handle">nested</td></tr></tbody>';
    mainRows(state.body)[0].appendChild(nested);
    state.controller.refresh();
    await flushPromises();
    expect(nested.querySelector("button")).toBeNull();
    const item = choose(state);
    state.body.appendChild(item);
    state.wrapper.unmount();
    expect(state.driver.destroy).toHaveBeenCalledTimes(1);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("rejects pickup from a nested table handle but permits only its own handle", async () => {
    const state = await fixture();
    const item = mainRows(state.body)[0];
    const own = item.querySelector("button")!;
    const nested = document.createElement("table");
    nested.innerHTML = '<tbody><tr item-index="0"><td><button class="vuetable-drag-handle">nested</button></td></tr></tbody>';
    item.appendChild(nested);
    const event = (target: EventTarget) => ({ target }) as Event;
    expect(state.driver.options.filter(event(own), item)).toBe(false);
    expect(state.driver.options.filter(event(nested.querySelector("button")!), item)).toBe(true);
  });

  it("refresh restores original handle content and listeners on teardown", async () => {
    const state = await fixture();
    const cell = state.wrapper.find("td.vuetable-td-component-handle").element;
    const button = cell.querySelector("button")!;
    state.controller.refresh();
    await flushPromises();
    expect(cell.querySelectorAll("button")).toHaveLength(1);
    state.wrapper.unmount();
    expect(cell.querySelector("button")).toBeNull();
    expect(cell.querySelector("i")).not.toBeNull();
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true }));
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("cancels a chosen row that never starts and ignores its stale end", async () => {
    const state = await fixture();
    const item = mainRows(state.body)[0];
    state.driver.options.onChoose({ item });
    state.driver.options.onUnchoose();
    await flushPromises();
    state.body.appendChild(item);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("removes transient driver clones when cancelled before the Vue patch", async () => {
    const state = await fixture();
    const original = Array.from(state.body.childNodes);
    const item = choose(state);
    const clone = item.cloneNode(true);
    state.body.appendChild(clone);
    state.body.appendChild(item);
    state.disabled.value = true;
    expect(Array.from(state.body.childNodes)).toEqual(original);
  });

  it("coordinates row and column pointer transactions and preserves outside-handle controls", async () => {
    const state = await fixture();
    const root = state.wrapper.findComponent(Vuetable).element;
    const started = vi.fn();
    root.addEventListener("vuetable-dnd-start", started);
    const item = choose(state);
    expect(started).toHaveBeenCalledTimes(1);
    expect(started.mock.calls[0][0].detail.kind).toBe("row");
    expect(state.driver.options.preventOnFilter).toBe(false);
    state.body.appendChild(item);
    root.dispatchEvent(new CustomEvent("vuetable-dnd-start", { detail: { kind: "column" } }));
    expect(mainRows(state.body)[0]).toBe(item);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    root.removeEventListener("vuetable-dnd-start", started);
  });

  it("destroys/rebinds when the underlying table ref is replaced", async () => {
    const table = ref<any>(null);
    const key = ref(0);
    let controller: ReturnType<typeof useRowDrag>;
    const onReorder = vi.fn();
    const rows = records();
    const wrapper = mount(defineComponent({ setup () {
      controller = useRowDrag(table, { onReorder });
      return () => h(Vuetable, { key: key.value, ref: table, apiMode: false, fields: ["__handle", "name"], data: rows });
    } }));
    await flushPromises();
    const first = drivers.instances.at(-1);
    const body = wrapper.find("tbody").element;
    const item = mainRows(body)[0];
    first.options.onChoose({ item });
    first.options.onStart({ item });
    body.appendChild(item);
    key.value++;
    await flushPromises();
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(drivers.instances.at(-1)).not.toBe(first);
    expect(controller!.ready.value).toBe(true);
    first.options.onEnd({ item });
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("does not initialize a late driver after unmount", async () => {
    const table = ref(null);
    const wrapper = mount(defineComponent({ setup () {
      useRowDrag(table, { onReorder: vi.fn() });
      return () => h(Vuetable, { ref: table, apiMode: false, fields: ["__handle", "name"], data: records() });
    } }));
    wrapper.unmount();
    await flushPromises();
    expect(drivers.instances).toHaveLength(0);
  });

  it("wrapper reserves local-data props, forwards slots/events and exposes the underlying table", async () => {
    const onRow = vi.fn();
    const wrapper = mount(VuetableDraggable, {
      props: { rows: records(), fields: ["__handle", "name"], apiMode: true, dataManager: vi.fn(), loadOnStart: true, "onVuetable:row-clicked": onRow },
      slots: { name: ({ rowData }: any) => h("b", rowData.name), beforeHeader: () => h("tr", [h("th", "forwarded")]) }
    });
    await flushPromises();
    const table = wrapper.findComponent(Vuetable);
    expect(table.props("apiMode")).toBe(false);
    expect(table.props("dataManager")).toBeNull();
    expect(table.props("loadOnStart")).toBe(false);
    expect(wrapper.find("b").text()).toBe("Ada");
    expect(wrapper.text()).toContain("forwarded");
    await wrapper.find("tbody tr").trigger("click");
    expect(onRow).toHaveBeenCalledTimes(1);
    expect((wrapper.vm as any).table.$el).toBe(table.vm.$el);
    expect((wrapper.vm as any).move(0, 1)).toBe(true);
    expect(wrapper.emitted("update:rows")?.[0][0]).toEqual([records()[1], records()[0], records()[2]]);
    expect(wrapper.emitted("reorder")).toHaveLength(1);
  });

  it("wrapper forwards declarative column slots", async () => {
    const wrapper = mount(VuetableDraggable, {
      props: { rows: records() },
      slots: { default: () => [h(VuetableColumn, { field: "__handle" }), h(VuetableColumn, { field: "name" }, { default: ({ row }: any) => h("em", row.name) })] }
    });
    await flushPromises();
    expect(wrapper.find("em").text()).toBe("Ada");
    expect(wrapper.findAll("button")).toHaveLength(3);
  });

  it.each([false, true].flatMap(declarative => [undefined, "sortOrder", "sort-order"].map(sortKey => ({ declarative, sortKey }))))("keeps cleared local sorting across row model updates (declarative=$declarative, binding=$sortKey)", async ({ declarative, sortKey }) => {
    const rows = ref(records());
    const wrapper = mount(defineComponent({ setup () {
      return () => h(VuetableDraggable, {
        rows: rows.value,
        ...sortKey ? { [sortKey]: undefined } : {},
        ...declarative ? {} : { fields: ["__handle", { name: "name", sortField: "name" }] },
        "onUpdate:rows": (value: typeof rows.value) => { rows.value = value; }
      }, declarative ? { default: () => [h(VuetableColumn, { field: "__handle" }), h(VuetableColumn, { field: "name", sortable: true })] } : {});
    } }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    const instance = draggable.vm as any;
    const table = wrapper.findComponent(Vuetable).vm as any;
    await wrapper.find("th.vuetable-th-name").trigger("click");
    expect(table.sortOrder).toHaveLength(1);
    expect(instance.move(0, 1)).toBe(false);
    table.clearSortOrder();
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    expect(instance.move(0, 1)).toBe(true);
    await flushPromises();
    expect(rows.value.map(row => row.id)).toEqual([2, 1, 3]);
    expect(table.sortOrder).toEqual([]);
    expect(wrapper.findAll(".vuetable-drag-handle")).toHaveLength(3);
    expect(instance.move(1, 2)).toBe(true);
    await flushPromises();
    expect(rows.value.map(row => row.id)).toEqual([2, 3, 1]);
    expect(table.sortOrder).toEqual([]);
  });

  it.each(["sortOrder", "sort-order"])("honors explicit %s including empty values and parent updates", async key => {
    const rows = ref(records());
    const sortOrder = ref<any[]>([]);
    const wrapper = mount(defineComponent({ setup () {
      return () => h(VuetableDraggable, {
        rows: rows.value, fields: ["__handle", { name: "name", sortField: "name" }], [key]: sortOrder.value,
        "onUpdate:rows": (value: typeof rows.value) => { rows.value = value; }
      });
    } }));
    await flushPromises();
    const table = wrapper.findComponent(Vuetable).vm as any;
    const instance = wrapper.findComponent(VuetableDraggable).vm as any;
    table.sortOrder = [{ field: "name", sortField: "name", direction: "desc" }];
    await flushPromises();
    expect(table.sortOrder).toHaveLength(1);
    rows.value = [...rows.value];
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    expect(instance.move(0, 1)).toBe(true);
    await flushPromises();
    sortOrder.value = [{ field: "name", sortField: "name", direction: "asc" }];
    await flushPromises();
    expect(table.sortOrder).toEqual(sortOrder.value);
    expect(instance.move(0, 1)).toBe(false);
    table.clearSortOrder();
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    rows.value = [...rows.value];
    await flushPromises();
    expect(table.sortOrder).toEqual(sortOrder.value);
    expect(instance.move(0, 1)).toBe(false);
    sortOrder.value = [];
    await flushPromises();
    expect(instance.move(0, 1)).toBe(true);
  });

  it.each(["sortOrder", "sort-order"])("tracks adding and removing a parent %s binding", async key => {
    const rows = ref(records());
    const bound = ref(false);
    const sortOrder = ref<any[]>([{ field: "name", sortField: "name", direction: "asc" }]);
    const wrapper = mount(defineComponent({ setup () {
      return () => h(VuetableDraggable, {
        rows: rows.value, fields: ["__handle", { name: "name", sortField: "name" }],
        ...bound.value ? { [key]: sortOrder.value } : {},
        "onUpdate:rows": (value: typeof rows.value) => { rows.value = value; }
      });
    } }));
    await flushPromises();
    const table = wrapper.findComponent(Vuetable).vm as any;
    const instance = wrapper.findComponent(VuetableDraggable).vm as any;
    expect(instance.move(0, 1)).toBe(true);
    await flushPromises();
    bound.value = true;
    await flushPromises();
    expect(table.sortOrder).toEqual(sortOrder.value);
    expect(instance.move(0, 1)).toBe(false);
    bound.value = false;
    await flushPromises();
    await wrapper.find("th.vuetable-th-name").trigger("click");
    expect(table.sortOrder).toHaveLength(1);
    table.clearSortOrder();
    await flushPromises();
    expect(instance.move(0, 1)).toBe(true);
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    expect(instance.move(1, 2)).toBe(true);
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    sortOrder.value = [];
    bound.value = true;
    await flushPromises();
    table.sortOrder = [{ field: "name", sortField: "name", direction: "desc" }];
    await flushPromises();
    rows.value = [...rows.value];
    await flushPromises();
    expect(table.sortOrder).toEqual([]);
    bound.value = false;
    await flushPromises();
    table.sortOrder = [{ field: "name", sortField: "name", direction: "desc" }];
    await flushPromises();
    rows.value = [...rows.value];
    await flushPromises();
    expect(table.sortOrder).toEqual([{ field: "name", sortField: "name", direction: "desc" }]);
  });

  it("exports column dragging without enabling wrapper column handles by default", async () => {
    expect(typeof useColumnDrag).toBe("function");
    const wrapper = mount(VuetableDraggable, { props: { rows: records(), fields: ["__handle", "name", "id"] } });
    await flushPromises();
    const instance = wrapper.vm as any;
    expect(instance.columns.ready.value).toBe(false);
    expect(instance.columns.move(1, 2)).toBe(false);
    expect(wrapper.find("[data-vuetable-column-drag-handle]").exists()).toBe(false);
    expect(wrapper.findAll(".vuetable-column-drag-handle")).toHaveLength(0);
    expect(instance.move(0, 1)).toBe(true);
    expect(wrapper.emitted("update:rows")).toHaveLength(1);
    expect(wrapper.emitted("update:fields")).toBeUndefined();
  });

  it("uncontrolled wrapper reorders internally without replacing object fields", async () => {
    const fields = Object.freeze([{ name: "__handle" }, { name: "name" }, { name: "id" }]);
    const onFields = vi.fn();
    const onOrder = vi.fn();
    const wrapper = mount(VuetableDraggable, {
      props: { rows: records(), fields, columnDrag: true, "onUpdate:fields": onFields, "onUpdate:columnOrder": onOrder }
    });
    await flushPromises();
    const instance = wrapper.vm as any;
    const columns = instance.columns;
    const headers = wrapper.findAll("thead th").map(cell => cell.element);
    expect(columns.ready.value).toBe(true);
    expect(columns.move(1, 2)).toBe(true);
    expect(onFields).not.toHaveBeenCalled();
    expect(onOrder).toHaveBeenCalledWith(["vuetable-field-handle", "id", "name"]);
    const event = wrapper.emitted("column-reorder")![0][0] as any;
    expect(event).toEqual({ fields: [fields[0], fields[2], fields[1]], order: ["vuetable-field-handle", "id", "name"], oldIndex: 1, newIndex: 2 });
    expect(event.fields).not.toBe(fields);
    expect(event.fields[2]).toBe(fields[1]);
    expect(wrapper.emitted("update:fields")).toBeUndefined();
    expect(wrapper.emitted("update:rows")).toBeUndefined();
    expect(wrapper.emitted("reorder")).toBeUndefined();
    await flushPromises();
    expect(wrapper.findComponent(Vuetable).props("fields")).toBe(fields);
    expect(wrapper.findAll("thead th").map(cell => cell.element)).toEqual([headers[0], headers[2], headers[1]]);
    expect((wrapper.findComponent(Vuetable).vm as any).tableFields.map((field: any) => field.name)).toEqual(event.order);
    expect(fields.map(field => field.name)).toEqual(["__handle", "name", "id"]);
  });

  it("uncontrolled wrapper reorders declarative slots without an order binding", async () => {
    const wrapper = mount(VuetableDraggable, {
      props: { rows: records(), columnDrag: true },
      slots: { default: () => [
        h(VuetableColumn, { field: "__handle" }),
        h(VuetableColumn, { field: "name" }, { default: ({ row }: any) => h("em", row.name) }),
        h(VuetableColumn, { field: "id" })
      ] }
    });
    await flushPromises();
    expect((wrapper.vm as any).columns.move(1, 2)).toBe(true);
    expect(wrapper.emitted("update:columnOrder")![0][0]).toEqual(["vuetable-field-handle", "id", "name"]);
    expect(wrapper.emitted("update:fields")).toBeUndefined();
    await flushPromises();
    expect((wrapper.findComponent(Vuetable).vm as any).tableFields.map((field: any) => field.name)).toEqual(["vuetable-field-handle", "id", "name"]);
    expect(wrapper.findAll("em").map(cell => cell.text())).toEqual(["Ada", "Grace", "Lin"]);
  });

  it("routes explicit columns through a bound columnOrder instead of replacing fields", async () => {
    const fields = ["__handle", "name", "id"];
    const onOrder = vi.fn();
    const wrapper = mount(VuetableDraggable, {
      props: { rows: records(), fields, columnOrder: [], columnDrag: true, "onUpdate:columnOrder": onOrder }
    });
    await flushPromises();
    expect((wrapper.vm as any).columns.move(1, 2)).toBe(true);
    expect(onOrder).toHaveBeenCalledWith(["vuetable-field-handle", "id", "name"]);
    expect(wrapper.emitted("update:fields")).toBeUndefined();
    expect(wrapper.emitted("column-reorder")).toHaveLength(1);
    expect(wrapper.findComponent(Vuetable).props("fields")).toEqual(fields);
  });

  it.each([false, true])("preserves declarative slots with controlled columnOrder (accepted=%s)", async accepted => {
    const order = ref<string[]>([]);
    const onOrder = vi.fn((value: string[]) => { if (accepted) order.value = value; });
    const wrapper = mount(defineComponent({ setup () {
      return () => h(VuetableDraggable, {
        rows: records(), columnOrder: order.value, columnDrag: true, "onUpdate:columnOrder": onOrder
      }, { default: () => [
        h(VuetableColumn, { field: "__handle" }),
        h(VuetableColumn, { field: "name" }, { default: ({ row }: any) => h("em", row.name) }),
        h(VuetableColumn, { field: "id" })
      ] });
    } }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    const table = wrapper.findComponent(Vuetable);
    const initial = table.vm.tableFields.map((field: any) => field.name);
    const next = [initial[0], initial[2], initial[1]];
    expect((draggable.vm as any).columns.move(1, 2)).toBe(true);
    expect(onOrder).toHaveBeenCalledWith(next);
    expect(draggable.emitted("update:fields")).toBeUndefined();
    expect((draggable.emitted("column-reorder")![0][0] as any).order).toEqual(next);
    await flushPromises();
    expect(table.vm.tableFields.map((field: any) => field.name)).toEqual(accepted ? next : initial);
    expect(wrapper.findAll("em").map(cell => cell.text())).toEqual(["Ada", "Grace", "Lin"]);
    expect(order.value).toEqual(accepted ? next : []);
  });

  it("wrapper accepts controlled column order while preserving row slots and forwarded events", async () => {
    const fields = ref(["__handle", "name", "id"]);
    const order = ref<string[]>([]);
    const rows = ref(records());
    const onRow = vi.fn();
    const wrapper = mount(defineComponent({ setup () {
      return () => h(VuetableDraggable, {
        rows: rows.value,
        fields: fields.value,
        columnOrder: order.value,
        columnDrag: true,
        "onUpdate:columnOrder": (value: string[]) => { order.value = value; },
        "onUpdate:rows": (value: typeof rows.value) => { rows.value = value; },
        "onVuetable:row-clicked": onRow
      }, { name: ({ rowData }: any) => h("b", rowData.name) });
    } }));
    await flushPromises();
    const draggable = wrapper.findComponent(VuetableDraggable);
    expect((draggable.vm as any).columns.move(1, 2)).toBe(true);
    await flushPromises();
    expect(fields.value).toEqual(["__handle", "name", "id"]);
    expect(order.value).toEqual(["vuetable-field-handle", "id", "name"]);
    expect(wrapper.findAll("tbody > tr")[0].text()).toContain("Ada");
    expect(wrapper.findAll("b").map(cell => cell.text())).toEqual(["Ada", "Grace", "Lin"]);
    await wrapper.find("tbody > tr").trigger("click");
    expect(onRow).toHaveBeenCalledTimes(1);
    expect((draggable.vm as any).move(0, 2)).toBe(true);
    await flushPromises();
    expect(rows.value.map(row => row.id)).toEqual([2, 3, 1]);
    expect(fields.value).toEqual(["__handle", "name", "id"]);
    expect(draggable.emitted("column-reorder")).toHaveLength(1);
    expect(draggable.emitted("reorder")).toHaveLength(1);
  });

  it("keeps row/column predicates independent and strips wrapper-only props", async () => {
    const wrapper = mount(VuetableDraggable, {
      props: {
        rows: records(), fields: ["__handle", "name", "id"], columnDrag: true,
        canDrag: () => false, columnCanDrag: (field: string) => field !== "id"
      }
    });
    await flushPromises();
    const instance = wrapper.vm as any;
    expect(instance.move(0, 1)).toBe(false);
    expect(instance.columns.move(2, 1)).toBe(false);
    expect(instance.columns.move(1, 2)).toBe(true);
    const table = wrapper.findComponent(Vuetable);
    for (const prop of ["rows", "disabled", "loading", "canDrag", "columnDrag", "columnCanDrag"]) {
      expect(table.vm.$attrs).not.toHaveProperty(prop);
    }
    expect(wrapper.attributes("column-drag")).toBeUndefined();
    expect(wrapper.attributes("column-can-drag")).toBeUndefined();
  });

  it("shared disabled/loading and columnDrag toggle guard the separate controllers", async () => {
    const wrapper = mount(VuetableDraggable, { props: { rows: records(), fields: ["__handle", "name", "id"], columnDrag: true } });
    await flushPromises();
    const instance = wrapper.vm as any;
    for (const prop of ["disabled", "loading"]) {
      await wrapper.setProps({ [prop]: true });
      await flushPromises();
      expect(instance.columns.move(1, 2)).toBe(false);
      expect(instance.move(0, 1)).toBe(false);
      await wrapper.setProps({ [prop]: false });
      await flushPromises();
    }
    expect(instance.columns.move(1, 2)).toBe(true);
    await wrapper.setProps({ columnDrag: false });
    await flushPromises();
    expect(instance.columns.move(1, 2)).toBe(false);
    expect(wrapper.find("[data-vuetable-column-drag-handle]").exists()).toBe(false);
    expect(instance.move(0, 1)).toBe(true);
  });
});

describe("optional driver loading", () => {
  afterEach(() => { vi.doUnmock("sortablejs"); });

  async function fresh (driver: () => any) {
    vi.resetModules();
    vi.doMock("sortablejs", driver);
    const { useRowDrag: createController } = await import("../src/dnd/useRowDrag");
    const table = ref<any>(null);
    const key = ref(0);
    const rows = records();
    const onReorder = vi.fn();
    let controller: ReturnType<typeof useRowDrag>;
    const wrapper = mount(defineComponent({ setup () {
      controller = createController(table, { onReorder });
      return () => h(Vuetable, { key: key.value, ref: table, apiMode: false, fields: ["__handle", "name"], data: rows });
    } }));
    await nextTick();
    return { wrapper, key, controller: controller!, onReorder };
  }

  it("reports an actionable missing-peer error without disabling controlled keyboard moves", async () => {
    const state = await fresh(() => { throw new Error("peer unavailable"); });
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value?.message).toContain("Install sortablejs");
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("does not create a driver when a pending import resolves after disposal", async () => {
    let resolve!: (value: any) => void;
    const pending = new Promise(value => { resolve = value; });
    const create = vi.fn();
    const state = await fresh(() => pending);
    state.wrapper.unmount();
    resolve({ default: create });
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
    expect(state.controller.move(0, 1)).toBe(false);
  });

  it("binds a pending import only to the current replacement table", async () => {
    let resolve!: (value: any) => void;
    const pending = new Promise(value => { resolve = value; });
    const targets: HTMLElement[] = [];
    const state = await fresh(() => pending);
    const oldBody = state.wrapper.find("tbody").element;
    state.key.value++;
    await flushPromises();
    resolve({ default: class {
      destroy () {}

      constructor (body: HTMLElement) { targets.push(body); }
    } });
    await flushPromises();
    expect(targets).toEqual([state.wrapper.find("tbody").element]);
    expect(targets[0]).not.toBe(oldBody);
    expect(state.controller.ready.value).toBe(true);
  });
});
