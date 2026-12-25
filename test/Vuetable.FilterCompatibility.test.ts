import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { createColumnPreview } from "../src/dnd/columnPreview";
import { columnFilterRow, columnInsertionCandidate } from "../src/dnd/insertionGesture";
import { useColumnDrag } from "../src/dnd/useColumnDrag";
import type { ColumnDragField } from "../src/dnd/useColumnDrag";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  options: any;

  destroy = vi.fn();

  constructor (header: HTMLElement, options: any) {
    this.options = options;
    drivers.instances.push(this);
  }
} }));

const leafHeaderError = "Column dragging requires an own standard leaf header.";
const roots: HTMLElement[] = [];
const previews: ReturnType<typeof createColumnPreview>[] = [];

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });
afterEach(() => {
  previews.splice(0).forEach(preview => preview.stop());
  roots.splice(0).forEach(root => root.remove());
});

function rectangle (element: Element, left: number, top: number, width: number, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
}

function filterCell (index = 0, tag = "td") {
  const cell = document.createElement(tag);
  cell.className = "vuetable-filter-cell";
  cell.innerHTML = `<label>Filter ${index}<input value="value ${index}"></label>`;
  return cell;
}

function gutterCell () {
  const cell = document.createElement("th");
  cell.className = "vuetable-th-gutter";
  return cell;
}

function createFilterRow (count: number, gutter = false) {
  const row = document.createElement("tr");
  row.className = "vuetable-filter-row";
  for (let index = 0; index < count; index++) row.appendChild(filterCell(index));
  if (gutter) row.appendChild(gutterCell());
  ["click", "keydown", "mousedown", "pointerdown"].forEach(name => row.addEventListener(name, event => event.stopPropagation()));
  row.addEventListener("dragstart", event => event.preventDefault());
  return row;
}

async function fixture (fields: ColumnDragField[] = ["first", "second", "third"], extra: Record<string, any> = {}) {
  const props = ref<Record<string, any>>({ columnOrder: [], ...extra });
  const table = ref<any>(null);
  const onReorder = vi.fn();
  let controller: ReturnType<typeof useColumnDrag>;
  const wrapper = mount(defineComponent({
    setup () {
      controller = useColumnDrag(table, { onReorder });
      return () => h(Vuetable, { ref: table, fields, apiMode: false, data: [], ...props.value });
    }
  }), { attachTo: document.body });
  await flushPromises();
  const header = wrapper.findAll("thead tr").at(-1)!.element as HTMLElement;
  const cells = () => Array.from(header.children).filter(cell => !cell.classList.contains("vuetable-th-gutter")) as HTMLElement[];
  const refresh = async () => { controller.refresh(); await flushPromises(); };
  const install = async () => {
    const row = createFilterRow(cells().length, !!header.querySelector(".vuetable-th-gutter"));
    header.parentElement!.appendChild(row);
    await refresh();
    return row;
  };
  return { wrapper, props, table, onReorder, controller: controller!, header, cells, refresh, install, driver: () => drivers.instances.at(-1) };
}

type State = Awaited<ReturnType<typeof fixture>>;

function choose (state: State, row: HTMLElement, index = 0) {
  const width = state.cells().length * 100;
  const root = state.table.value.$el as HTMLElement;
  [root, ...Array.from(root.querySelectorAll(".vuetable-head-wrapper, .vuetable-body-wrapper"))].forEach(element => rectangle(element, 0, 0, width + 20, 200));
  [state.header, row].forEach((element, rowIndex) => {
    rectangle(element, 0, rowIndex * 40, width + 20, 40);
    Array.from(element.children).forEach((cell, position) => rectangle(cell, position * 100, rowIndex * 40, cell.classList.contains("vuetable-th-gutter") ? 20 : 100, 40));
  });
  const item = state.cells()[index];
  const driver = state.driver();
  driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: index * 100 + 50, clientY: 20 }) });
  driver.options.onStart({ item });
  return { item, driver };
}

function dispatch (target: Element, type: string, clientX: number, clientY: number, transfer?: { dropEffect: string }) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  if (transfer) Object.defineProperty(event, "dataTransfer", { value: transfer });
  target.dispatchEvent(event);
  return event;
}

const marker = () => document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker");
const overlay = () => document.querySelector<HTMLElement>(".vuetable-column-drag-preview");
const fragments = () => Array.from(overlay()?.querySelectorAll<HTMLElement>(":scope > .vuetable-column-drag-preview-fragment") || []);

describe("column dragging with a headless filter row", () => {
  it("binds the real leaf header, never the filter row", async () => {
    const state = await fixture();
    const row = await state.install();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.error.value).toBeNull();
    expect(state.header.querySelectorAll(".vuetable-column-drag-handle")).toHaveLength(3);
    expect(row.querySelector(".vuetable-column-drag-handle")).toBeNull();
    expect(state.controller.move(0, 2)).toBe(true);
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["second", "third", "first"]);
  });

  it("moves a column from the keyboard", async () => {
    const state = await fixture();
    await state.install();
    state.cells()[0].querySelector(".vuetable-column-drag-handle")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }));
    expect(state.onReorder).toHaveBeenCalledOnce();
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["second", "first", "third"]);
  });

  it("keeps working while the filter row is toggled without a refresh", async () => {
    const state = await fixture();
    expect(state.controller.ready.value).toBe(true);
    const row = createFilterRow(3);
    state.header.after(row);
    expect(state.controller.move(0, 1)).toBe(true);
    row.remove();
    expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(2);
  });

  it("keeps grouped headers and their segment limits", async () => {
    const state = await fixture([{ name: "a", group: "X" }, { name: "b", group: "X" }, { name: "c", group: "Y" }], { groupBy: "group" });
    expect(state.wrapper.find(".vuetable-header-groups").exists()).toBe(true);
    await state.install();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.controller.move(0, 1)).toBe(true);
    state.wrapper.find(".vuetable-header-groups").element.classList.remove("vuetable-header-groups");
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
  });

  it("keeps fixed-header ownership and requires a matching gutter", async () => {
    const state = await fixture(["a", "b"], { tableHeight: "200px" });
    state.table.value.scrollVisible = true;
    await flushPromises();
    const row = await state.install();
    expect(state.header.closest(".vuetable-head-wrapper")).not.toBeNull();
    expect(row.lastElementChild!.classList.contains("vuetable-th-gutter")).toBe(true);
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(0, 1)).toBe(true);
    row.prepend(row.lastElementChild!);
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
    row.firstElementChild!.remove();
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value?.message).toBe(leafHeaderError);
  });

  it.each([
    ["colspan", "2"], ["rowspan", "2"], ["rowspan", "0"]
  ])("rejects a filter gutter with %s=%s", async (attribute, value) => {
    const state = await fixture(["a", "b"], { tableHeight: "200px" });
    state.table.value.scrollVisible = true;
    await flushPromises();
    const row = await state.install();
    expect(state.controller.ready.value).toBe(true);
    row.lastElementChild!.setAttribute(attribute, value);
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value?.message).toBe(leafHeaderError);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  const malformed: [string, (row: HTMLTableRowElement) => void][] = [
    ["a missing cell", row => { row.deleteCell(0); }],
    ["an extra cell", row => { row.appendChild(filterCell()); }],
    ["a header cell in place of a filter cell", row => { row.cells[1].replaceWith(filterCell(1, "th")); }],
    ["an unmarked cell", row => { row.cells[1].className = ""; }],
    ["a column span", row => { row.cells[1].setAttribute("colspan", "2"); }],
    ["a row span", row => { row.cells[1].setAttribute("rowspan", "2"); }],
    ["an unexpected gutter", row => { row.appendChild(gutterCell()); }],
    ["no filter-row class", row => { row.className = ""; }],
    ["a second filter row", row => { row.after(createFilterRow(3)); }],
    ["an unrelated trailing row", row => { row.after(document.createElement("tr")); }],
    ["a position before the leaf header", row => { row.parentElement!.prepend(row); }],
    ["only a nested filter row", row => {
      const outer = document.createElement("tr");
      outer.innerHTML = "<td><table><tbody></tbody></table></td>";
      row.replaceWith(outer);
      outer.querySelector("tbody")!.appendChild(row);
    }]
  ];

  it.each(malformed)("rejects a filter row with %s", async (_description, corrupt) => {
    const state = await fixture();
    const row = await state.install();
    expect(state.controller.ready.value).toBe(true);
    corrupt(row);
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.error.value?.message).toBe(leafHeaderError);
    expect(state.controller.move(0, 1)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
    Array.from(state.header.parentElement!.children).filter(element => element !== state.header).forEach(element => element.remove());
    await state.install();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.error.value).toBeNull();
  });

  it.each(["span", "nested table"])("still rejects a leaf header with a %s above a valid filter row", async kind => {
    const state = await fixture();
    await state.install();
    if (kind === "span") state.cells()[0].setAttribute("rowspan", "2");
    else {
      const nested = document.createElement("table");
      nested.createTHead().appendChild(createFilterRow(1));
      state.cells()[0].appendChild(nested);
    }
    await state.refresh();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
  });

  it.each([
    { fixed: false, nestedTarget: false }, { fixed: false, nestedTarget: true },
    { fixed: true, nestedTarget: false }, { fixed: true, nestedTarget: true }
  ])("commits a drop over a matching filter cell (fixed=$fixed, control=$nestedTarget)", async ({ fixed, nestedTarget }) => {
    const state = await fixture(undefined, { tableHeight: fixed ? "200px" : null });
    const row = await state.install();
    const { item, driver } = choose(state, row);
    const target = nestedTarget ? row.children[2].querySelector("input")! : row.children[2];
    dispatch(target, "mousemove", 275, 60);
    expect(marker()!.style.display).toBe("block");
    expect(marker()!.style.left).toBe("300px");
    expect(overlay()?.getAttribute("data-drop-state")).toBe("allowed");
    dispatch(target, "mouseup", 275, 60);
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledOnce();
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["second", "third", "first"]);
    expect(marker()).toBeNull();
    expect(overlay()).toBeNull();
  });

  it("keeps the candidate when the pointer crosses from the header into the filter row", async () => {
    const state = await fixture();
    const row = await state.install();
    const { item, driver } = choose(state, row, 2);
    const ghost = document.createElement("th");
    ghost.className = "vuetable-column-drag-fallback";
    state.header.appendChild(ghost);
    dispatch(state.cells()[0], "mousemove", 25, 20);
    const left = marker()!.style.left;
    expect(marker()!.style.display).toBe("block");
    dispatch(row.children[0], "mousemove", 25, 60);
    expect(marker()!.style.display).toBe("block");
    expect(marker()!.style.left).toBe(left);
    dispatch(row.children[0], "mouseup", 25, 60);
    ghost.remove();
    driver.options.onEnd({ item });
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["third", "first", "second"]);
  });

  it.each(["own column", "nested table", "span", "extra row"])("clears a valid candidate over a filter target with %s", async obstacle => {
    const state = await fixture();
    const row = await state.install();
    const { item, driver } = choose(state, row);
    dispatch(row.children[2], "mousemove", 275, 60);
    expect(marker()!.style.display).toBe("block");
    let target: Element = row.children[2];
    let clientX = 275;
    if (obstacle === "own column") { target = row.children[0]; clientX = 50; }
    if (obstacle === "nested table") {
      target.innerHTML = "<table><tbody><tr><td>Calendar</td></tr></tbody></table>";
      target = target.querySelector("td")!;
      rectangle(target, 200, 40, 100, 40);
    }
    if (obstacle === "span") row.children[1].setAttribute("colspan", "2");
    if (obstacle === "extra row") row.after(document.createElement("tr"));
    dispatch(target, "mousemove", clientX, 60);
    expect(marker()!.style.display).toBe("none");
    expect(overlay()?.getAttribute("data-drop-state")).toBe("forbidden");
    dispatch(target, "mouseup", clientX, 60);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("accepts filter content that renders its own table", async () => {
    const state = await fixture();
    const row = await state.install();
    row.children[1].innerHTML = "<table><tbody><tr><td>Calendar</td></tr></tbody></table>";
    await state.refresh();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(0, 1)).toBe(true);
  });

  it("does not let a native column drop insert the header text into a filter control", async () => {
    const state = await fixture();
    const row = await state.install();
    const { item, driver } = choose(state, row);
    const own = { dropEffect: "move" };
    expect(dispatch(row.children[0].querySelector("input")!, "dragover", 50, 60, own).defaultPrevented).toBe(true);
    expect(own.dropEffect).toBe("none");
    const input = row.children[2].querySelector("input")!;
    const accepted = { dropEffect: "move" };
    expect(dispatch(input, "dragover", 275, 60, accepted).defaultPrevented).toBe(true);
    expect(accepted.dropEffect).toBe("move");
    expect(dispatch(input, "drop", 275, 60, accepted).defaultPrevented).toBe(true);
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledOnce();
  });

  it("leaves native events outside the filter row and inactive gestures untouched", async () => {
    const state = await fixture();
    const row = await state.install();
    const input = row.children[2].querySelector("input")!;
    expect(dispatch(input, "dragover", 275, 60).defaultPrevented).toBe(false);
    expect(dispatch(input, "drop", 275, 60).defaultPrevented).toBe(false);
    choose(state, row);
    const transfer = { dropEffect: "move" };
    expect(dispatch(state.cells()[0], "dragover", 50, 20, transfer).defaultPrevented).toBe(false);
    expect(dispatch(state.cells()[2], "dragover", 275, 20, transfer).defaultPrevented).toBe(true);
    expect(dispatch(state.cells()[2], "drop", 275, 20, transfer).defaultPrevented).toBe(false);
    expect(transfer.dropEffect).toBe("move");
  });
});

function markup (grouped = false) {
  const root = document.createElement("div");
  root.className = "vuetable-root";
  root.innerHTML = `<div class="vuetable-body-wrapper"><table><thead>
    ${grouped ? "<tr class=\"vuetable-header-groups\"><th colspan=\"2\">Group</th><th>Rest</th></tr>" : ""}
    <tr class="leaf"><th>First</th><th>Second</th><th>Third</th></tr></thead>
    <tbody class="vuetable-body"><tr item-index="0"><td>A</td><td>B</td><td>C</td></tr></tbody></table></div>`;
  document.body.appendChild(root);
  roots.push(root);
  const header = root.querySelector<HTMLElement>(".leaf")!;
  const cells = Array.from(header.children) as HTMLElement[];
  const arrange = () => {
    [root, root.firstElementChild!].forEach(element => rectangle(element, 0, 0, 300, 200));
    root.querySelectorAll("tr").forEach((row, rowIndex) => {
      rectangle(row, 0, rowIndex * 40, 300, 40);
      Array.from(row.children).forEach((cell, index) => rectangle(cell, index * 100, rowIndex * 40, 100, 40));
    });
  };
  return { root, header, cells, arrange };
}

describe("filter row hit testing", () => {
  function candidate (state: ReturnType<typeof markup>, target: Element) {
    state.arrange();
    const bounds = target.getBoundingClientRect();
    return columnInsertionCandidate(state.root, state.header, state.cells, state.cells[0], { x: 275, y: bounds.top + 10 }, target,
      { left: 0, right: 100, pointerX: 50, firstIndex: 0, lastIndex: 2 });
  }

  it.each([false, true])("maps a filter cell to its header column (grouped=%s)", grouped => {
    const state = markup(grouped);
    const row = createFilterRow(3);
    state.header.after(row);
    expect(candidate(state, row.children[2])).toMatchObject({ index: 2, related: 2, left: 300, top: 0, height: 200 });
    expect(candidate(state, state.cells[2])).toMatchObject({ index: 2, related: 2 });
    expect(candidate(state, state.root.querySelector("tbody td:last-child")!)).toMatchObject({ index: 2, related: 2 });
  });

  it("rejects a filter row covered by a group-row span", () => {
    const state = markup(true);
    const row = createFilterRow(3);
    state.header.after(row);
    state.root.querySelector(".vuetable-header-groups th")!.setAttribute("rowspan", "3");
    expect(candidate(state, row.children[2])).toBeNull();
  });

  it("rejects filter-like rows outside the owned header section", () => {
    const state = markup();
    const foreign = createFilterRow(3);
    state.root.querySelector("tbody")!.prepend(foreign);
    expect(candidate(state, foreign.children[2])).toBeNull();
    state.header.before(foreign);
    expect(candidate(state, foreign.children[2])).toBeNull();
  });

  it("rejects the filter gutter", () => {
    const state = markup();
    state.header.appendChild(gutterCell());
    const row = createFilterRow(3, true);
    state.header.after(row);
    expect(columnFilterRow(state.header, 3)).toBe(row);
    expect(candidate(state, row.lastElementChild!)).toBeNull();
  });
});

describe("column preview with a filter row", () => {
  function start (state: ReturnType<typeof markup>, resolver?: () => HTMLElement | null) {
    state.arrange();
    const preview = createColumnPreview(state.root, state.cells[1], { x: 110, y: 10 }, resolver);
    previews.push(preview);
    preview.start();
    return preview;
  }

  it("copies the header, its filter cell, and the body as one continuous column", () => {
    const state = markup();
    const row = createFilterRow(3);
    state.header.after(row);
    const original = state.root.innerHTML;
    start(state, () => columnFilterRow(state.header, 3));
    expect(fragments().map(fragment => fragment.textContent)).toEqual(["Second", "Filter 1", "B"]);
    expect(fragments().map(fragment => fragment.style.top)).toEqual(["0px", "40px", "80px"]);
    expect(overlay()!.querySelector("input")!.value).toBe("value 1");
    expect(overlay()!.querySelector("input")!.hasAttribute("disabled")).toBe(true);
    expect(state.root.innerHTML).toBe(original);
  });

  it("tracks filter-row changes and ignores the engine ghost during a drag", () => {
    const state = markup();
    const row = createFilterRow(3);
    state.header.after(row);
    start(state, () => columnFilterRow(state.header, 3));
    const ghost = document.createElement("th");
    ghost.className = "vuetable-column-drag-fallback";
    state.header.appendChild(ghost);
    window.dispatchEvent(new Event("resize"));
    expect(fragments()).toHaveLength(3);
    ghost.remove();
    row.remove();
    window.dispatchEvent(new Event("resize"));
    expect(fragments().map(fragment => fragment.textContent)).toEqual(["Second", "B"]);
    state.header.after(row, createFilterRow(3));
    window.dispatchEvent(new Event("resize"));
    expect(fragments()).toHaveLength(0);
  });

  it("keeps the no-filter preview and the strict legacy trailing-row check", () => {
    const plain = markup();
    const preview = start(plain, () => columnFilterRow(plain.header, 3));
    const resolved = overlay()!.innerHTML;
    preview.stop();
    const legacy = start(plain);
    expect(overlay()!.innerHTML).toBe(resolved);
    expect(fragments()).toHaveLength(2);
    legacy.stop();
    plain.header.after(createFilterRow(3));
    start(plain);
    expect(fragments()).toHaveLength(0);
  });
});
