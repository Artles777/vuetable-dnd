import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore
import Sortable from "sortablejs";
import Vuetable from "vuetable-next/vue3/table";
import { useRowDrag } from "../src/dnd/useRowDrag";
import { useColumnDrag } from "../src/dnd/useColumnDrag";

enableAutoUnmount(afterEach);
const hitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
afterEach(() => {
  Sortable.active?._onDrop(new MouseEvent("mouseup"));
  vi.restoreAllMocks();
  if (hitTest) Object.defineProperty(document, "elementFromPoint", hitTest);
  else delete (document as any).elementFromPoint;
});

type Kind = "row" | "column";
const records = () => Array.from({ length: 6 }, (_, index) => ({ id: index + 1, a: `A${index}`, b: `B${index}`, c: `C${index}` }));
const definitions = () => [{ name: "a", group: "X" }, { name: "b", group: "X" }, { name: "c", group: "X" }];

async function fixture (kind: Kind, accept = false) {
  const rows = ref(records());
  const fields = ref<any[]>(kind === "row" ? ["__handle", "a", "b"] : definitions());
  const props = ref<Record<string, any>>({ columnOrder: [], groupBy: kind === "column" ? "group" : null });
  const table = ref<any>(null);
  const key = ref(0);
  const disabled = ref(false);
  const loading = ref(false);
  const onReorder = vi.fn(event => {
    if (!accept) return;
    if (kind === "row") rows.value = event.rows;
    else props.value.columnOrder = event.order;
  });
  let controller: ReturnType<typeof useRowDrag>;
  const wrapper = mount(defineComponent({ setup () {
    controller = kind === "row" ? useRowDrag(table, { onReorder, disabled, loading }) : useColumnDrag(table, { onReorder, disabled, loading });
    return () => h(Vuetable, { key: key.value, ref: table, apiMode: false, data: rows.value, fields: fields.value, ...props.value });
  } }), { attachTo: document.body });
  await flushPromises();

  async function start (fallback = false, touch = false, sourceIndex = 0, rowGeometry?: { heights: number[]; grab: number }) {
    await flushPromises();
    expect(controller!.ready.value).toBe(true);
    const root = wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
    const cells = Array.from(root.children).filter(cell => cell.matches(kind === "row" ? "tr[item-index]" : "th:not(.vuetable-th-gutter)")) as HTMLElement[];
    const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON () {} }) as DOMRect;
    const rowHeights = rowGeometry?.heights || cells.map(() => 40);
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(rect(0, 0, kind === "row" ? 300 : cells.length * 100, kind === "row" ? rowHeights.reduce((total, height) => total + height, 0) : 40));
    cells.forEach((cell, index) => {
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(kind === "row" ? rect(0, rowHeights.slice(0, index).reduce((total, height) => total + height, 0), 300, rowHeights[index]) : rect(index * 100, 0, 100, 40));
    });
    if (kind === "column") wrapper.findAll("tbody > tr[item-index], tfoot > tr").forEach((row, rowIndex) => {
      Array.from(row.element.children).forEach((cell, columnIndex) => {
        vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(rect(columnIndex * 100, 40 + rowIndex * 40, 100, 40));
      });
    });
    if (kind === "column") vi.spyOn(wrapper.find(".vuetable-body-wrapper").element, "getBoundingClientRect")
      .mockReturnValue(rect(0, 0, cells.length * 100, (wrapper.findAll("tbody > tr[item-index], tfoot > tr").length + 1) * 40));
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (clientX: number, clientY: number) => {
      if (kind === "column") return [...cells, ...wrapper.findAll("tbody > tr[item-index] > td, tfoot > tr > td").map(cell => cell.element)].find(cell => {
        const bounds = cell.getBoundingClientRect();
        return clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom;
      }) || document.body;
      const bounds = root.getBoundingClientRect();
      if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return document.body;
      return cells.find(cell => {
        const bounds = cell.getBoundingClientRect();
        return clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom;
      }) || root;
    } });
    const driver = Sortable.get(root);
    if (fallback) driver.nativeDraggable = false;
    const item = cells[sourceIndex];
    const original = Array.from(root.childNodes);
    const dispatch = (target: Element, type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      if (type.startsWith("touch")) {
        Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ identifier: 1, clientX, clientY, target: item }] });
        Object.defineProperty(event, "changedTouches", { value: [{ identifier: 1, clientX, clientY, target: item }] });
      }
      target.dispatchEvent(event);
      return event;
    };
    const eventAt = (type: string, index: number, after = true) => {
      const clientX = kind === "row" ? 50 : index * 100 + (after ? 75 : 25);
      const bounds = cells[index].getBoundingClientRect();
      const clientY = kind === "row" ? bounds.top + bounds.height * (after ? 0.75 : 0.25) : 20;
      dispatch(cells[index], type, clientX, clientY);
    };
    const startX = kind === "column" ? sourceIndex * 100 + 10 : 10;
    const startY = kind === "row" ? item.getBoundingClientRect().top + (rowGeometry?.grab ?? 10) : 10;
    const down = new MouseEvent(touch ? "touchstart" : "mousedown", { bubbles: true, cancelable: true, button: 0, clientX: startX, clientY: startY });
    if (touch) Object.defineProperty(down, "touches", { value: [{ identifier: 1, clientX: startX, clientY: startY, target: item.querySelector("button") }] });
    item.querySelector("button")!.dispatchEvent(down);
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    const transfer = { setData: vi.fn(), setDragImage: vi.fn((image: HTMLElement) => {
      expect(image.isConnected).toBe(true);
      expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    }) };
    if (fallback) {
      if (touch) await new Promise(resolve => setTimeout(resolve, 170));
      eventAt(touch ? "touchmove" : "mousemove", cells.length - 1);
    } else {
      const event = new MouseEvent("dragstart", { bubbles: true, cancelable: true, clientX: 10, clientY: startY });
      Object.defineProperty(event, "dataTransfer", { value: transfer });
      item.dispatchEvent(event);
    }
    await vi.waitFor(() => expect(Sortable.active).toBe(driver), { interval: 5 });
    const initialPreviewLeft = document.querySelector<HTMLElement>(".vuetable-column-drag-preview")?.style.left;
    const move = (index = cells.length - 1, after = true) => eventAt(touch ? "touchmove" : fallback ? "mousemove" : "dragover", index, after);
    move();
    const stable = () => expect(Array.from(root.childNodes).filter(node => node !== Sortable.ghost && node !== Sortable.clone)).toEqual(original);
    const release = () => eventAt(touch ? "touchend" : fallback ? "mouseup" : "drop", cells.length - 1);
    return { driver, root, cells, item, original, move, stable, release, transfer, initialPreviewLeft, dispatch };
  }
  return { wrapper, rows, fields, props, table, key, disabled, loading, onReorder, controller: controller!, start };
}

describe("real Sortable stable-DOM gesture stress", () => {
  it.each((["row", "column"] as const).flatMap(kind => (["absent", "before", "during"] as const).map(timing => ({ kind, timing }))))("DND04-R9 preserves the current source transform during no-event cleanup ($kind, $timing)", async ({ kind, timing }) => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
    try {
      const state = await fixture(kind);
      const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
      const item = root.children[0] as HTMLElement;
      const handle = item.querySelector("button")!;
      expect(Sortable.get(root).nativeDraggable).toBe(true);
      const fire = (type: string) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
        Object.defineProperties(event, { pointerType: { value: "touch" }, pointerId: { value: 1 }, isPrimary: { value: true } });
        handle.dispatchEvent(event);
      };
      const expected = timing === "absent" ? ["", ""] : ["translateY(17px)", "important"];
      const transform = () => [item.style.getPropertyValue("transform"), item.style.getPropertyPriority("transform")];
      if (timing === "before") item.style.setProperty("transform", expected[0], expected[1]);
      fire("pointerdown");
      expect(Sortable.dragged).toBe(item);
      expect(Sortable.active).toBeFalsy();
      expect(item.style.willChange).toBe("all");
      if (timing === "during") item.style.setProperty("transform", expected[0], expected[1]);
      expect(transform()).toEqual(expected);
      fire("pointercancel");
      await flushPromises();
      expect(state.onReorder).not.toHaveBeenCalled();
      expect(item.isConnected).toBe(true);
      expect(transform()).toEqual(expected);
    } finally {
      if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
      else delete (window as any).PointerEvent;
    }
  });

  it.each((["row", "column"] as const).flatMap(kind => (["pointerup", "pointercancel"] as const).map(terminal => ({ kind, terminal }))))("DND04-R8 restores pending source state without a later release ($kind, $terminal)", async ({ kind, terminal }) => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
    try {
      const state = await fixture(kind);
      const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
      const item = root.children[0] as HTMLElement;
      const handle = item.querySelector("button")!;
      const driver = Sortable.get(root);
      expect(driver.nativeDraggable).toBe(true);
      expect(driver.options.supportPointer).toBe(true);
      expect(driver.options.delay).toBeGreaterThan(0);
      const fire = (type: string) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
        Object.defineProperties(event, { pointerType: { value: "touch" }, pointerId: { value: 1 }, isPrimary: { value: true } });
        handle.dispatchEvent(event);
      };
      item.setAttribute("draggable", "true");
      item.style.setProperty("will-change", "opacity", "important");
      fire("pointerdown");
      expect(item.style.willChange).toBe("all");
      expect(Sortable.active).toBeFalsy();
      fire(terminal);
      await new Promise(resolve => setTimeout(resolve, driver.options.delay + 25));
      await flushPromises();
      expect(Sortable.active).toBeFalsy();
      expect(state.onReorder).not.toHaveBeenCalled();
      expect(item.isConnected).toBe(true);
      expect([item.getAttribute("draggable"), item.style.willChange, item.style.getPropertyPriority("will-change")]).toEqual(["true", "opacity", "important"]);
    } finally {
      if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
      else delete (window as any).PointerEvent;
    }
  });

  it.each((["row", "column"] as const).flatMap(kind => ([undefined, 1, 2] as const).flatMap(cancelPointer => (["loading", "pointerup"] as const).flatMap(ending => ([undefined, "true", "false", null] as const).map(edit => ({ kind, cancelPointer, ending, edit }))))))("DND04-R7 preserves pending source ownership ($kind, cancelPointer=$cancelPointer, ending=$ending, edit=$edit)", async ({ kind, cancelPointer, ending, edit }) => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
    try {
      const state = await fixture(kind);
      const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
      const item = root.children[0] as HTMLElement;
      const second = root.children[1] as HTMLElement;
      const driver = Sortable.get(root);
      expect(driver.nativeDraggable).toBe(true);
      expect(driver.options.supportPointer).toBe(true);
      expect(driver.options.delay).toBeGreaterThan(0);
      const fire = (target: Element, type: string, pointerId: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
        Object.defineProperties(event, { pointerType: { value: "touch" }, pointerId: { value: pointerId }, isPrimary: { value: pointerId === 1 } });
        target.dispatchEvent(event);
      };
      item.setAttribute("draggable", "true");
      fire(item.querySelector("button")!, "pointerdown", 1);
      expect(item.style.willChange).toBe("all");
      expect(Sortable.active).toBeFalsy();
      fire(second, "pointerdown", 2);
      if (cancelPointer !== undefined) fire(cancelPointer === 1 ? item : second, "pointercancel", cancelPointer);
      if (edit !== undefined) {
        if (edit === null) item.removeAttribute("draggable");
        else item.setAttribute("draggable", edit);
        item.style.setProperty("will-change", "opacity", "important");
        if (cancelPointer !== undefined) fire(second, "pointercancel", 2);
      }
      await Promise.resolve();
      if (ending === "loading") state.loading.value = true;
      else fire(item, "pointerup", 1);
      await flushPromises();
      expect(state.onReorder).not.toHaveBeenCalled();
      expect(Sortable.active).toBeFalsy();
      expect(item.isConnected).toBe(true);
      expect([item.getAttribute("draggable"), item.style.willChange, item.style.getPropertyPriority("will-change")])
        .toEqual([edit === undefined ? "true" : edit, edit === undefined ? "" : "opacity", edit === undefined ? "" : "important"]);
    } finally {
      if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
      else delete (window as any).PointerEvent;
    }
  });

  it.each((["row", "column"] as const).flatMap(kind => [false, true].map(secondaryCancel => ({ kind, secondaryCancel }))))("DND04-R6 keeps source observation after nonterminating pointercancel ($kind, secondaryCancel=$secondaryCancel)", async ({ kind, secondaryCancel }) => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
    try {
      const state = await fixture(kind, true);
      const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
      const cells = Array.from(root.children) as HTMLElement[];
      const driver = Sortable.get(root);
      expect(driver.options.supportPointer).toBe(true);
      const rect = (left: number, top: number, width: number, height: number) => ({
        left, right: left + width, top, bottom: top + height, width, height, x: left, y: top, toJSON () {}
      }) as DOMRect;
      cells.forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(
        kind === "row" ? rect(0, 40 * index, 300, 40) : rect(100 * index, 0, 100, 40)));
      vi.spyOn(root, "getBoundingClientRect").mockReturnValue(kind === "row" ? rect(0, 0, 300, 240) : rect(0, 0, 300, 40));
      vi.spyOn(state.wrapper.find(".vuetable-body-wrapper").element, "getBoundingClientRect").mockReturnValue(rect(0, 0, 300, 240));
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (clientX: number, clientY: number) => cells.find(cell => {
        const bounds = cell.getBoundingClientRect();
        return clientX >= bounds.left && clientX < bounds.right && clientY >= bounds.top && clientY < bounds.bottom;
      }) || document.body });
      const fire = (target: Element, type: string, pointerId: number, clientX: number, clientY: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
        Object.defineProperties(event, { pointerType: { value: "touch" }, pointerId: { value: pointerId }, isPrimary: { value: pointerId === 1 } });
        target.dispatchEvent(event);
      };
      fire(cells[0].querySelector("button")!, "pointerdown", 1, 10, 10);
      await new Promise(resolve => setTimeout(resolve, 175));
      const clientX = kind === "row" ? 50 : 275;
      const clientY = kind === "row" ? 225 : 20;
      fire(cells[0], "pointermove", 1, clientX, clientY);
      await vi.waitFor(() => expect(Sortable.active).toBe(driver), { interval: 5 });
      fire(cells[0], "pointermove", 1, clientX, clientY);
      expect(driver.nativeDraggable).toBe(true);
      fire(cells.at(-1)!, "pointerdown", 2, clientX, clientY);
      if (secondaryCancel) fire(cells.at(-1)!, "pointercancel", 2, clientX, clientY);
      expect(Sortable.active).toBe(driver);
      expect(state.onReorder).not.toHaveBeenCalled();
      cells[0].setAttribute("draggable", "true");
      cells[0].style.setProperty("will-change", "opacity", "important");
      fire(cells[0], "pointerup", 1, clientX, clientY);
      await flushPromises();
      expect(Sortable.active).toBeFalsy();
      expect(state.onReorder).toHaveBeenCalledTimes(1);
      expect([cells[0].getAttribute("draggable"), cells[0].style.willChange, cells[0].style.getPropertyPriority("will-change")]).toEqual(["true", "opacity", "important"]);
    } finally {
      if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
      else delete (window as any).PointerEvent;
    }
  });

  it.each((["row", "column"] as const).flatMap(kind => [false, true].map(late => ({ kind, late }))))("DND04-R5a ignores old-source dragend during a later $kind drag (late=$late)", async ({ kind, late }) => {
    const state = await fixture(kind);
    const first = await state.start(false, false, 0);
    state.loading.value = true;
    await flushPromises();
    expect(Sortable.active).toBeFalsy();
    state.loading.value = false;
    await flushPromises();
    const second = await state.start(false, false, 1);
    expect(first.item.isConnected).toBe(true);
    expect(second.item).not.toBe(first.item);
    if (late) first.item.dispatchEvent(new MouseEvent("dragend", { bubbles: true, cancelable: true }));
    expect(Sortable.active).toBe(second.driver);
    second.item.setAttribute("draggable", "false");
    second.item.style.setProperty("will-change", "opacity", "important");
    second.release();
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(second.item.isConnected).toBe(true);
    expect([second.item.getAttribute("draggable"), second.item.style.willChange, second.item.style.getPropertyPriority("will-change")]).toEqual(["false", "opacity", "important"]);
  });

  it.each(["row", "column"] as const)("DND04-R5b preserves source edits when another finger terminates %s dragging without committing", async kind => {
    const state = await fixture(kind);
    const drag = await state.start(true, true);
    drag.item.setAttribute("draggable", "true");
    drag.item.style.setProperty("will-change", "opacity", "important");
    const event = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      touches: { value: [{ identifier: 1, clientX: 10, clientY: 10, target: drag.item }] },
      changedTouches: { value: [{ identifier: 2, clientX: 10, clientY: 10, target: drag.item }] }
    });
    drag.item.dispatchEvent(event);
    await flushPromises();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(Sortable.active).toBeFalsy();
    expect([drag.item.getAttribute("draggable"), drag.item.style.willChange, drag.item.style.getPropertyPriority("will-change")]).toEqual(["true", "opacity", "important"]);
  });

  it.each((["row", "column"] as const).flatMap(kind => (["pending", "active", "release"] as const).map(phase => ({ kind, phase }))))("DND04-R4 preserves source property ownership on $kind $phase", async ({ kind, phase }) => {
    const state = await fixture(kind);
    const item = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element as HTMLElement;
    item.removeAttribute("draggable");
    let release: (() => void) | undefined;
    if (phase === "pending") {
      const handle = item.querySelector("button")!;
      const finger = { identifier: 3, clientX: 10, clientY: 10, target: handle };
      const event = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: [finger] }, changedTouches: { value: [finger] } });
      handle.dispatchEvent(event);
      expect(Sortable.active).toBeFalsy();
      expect(item.getAttribute("draggable")).toBeNull();
      item.setAttribute("draggable", "true");
    } else {
      const drag = await state.start();
      expect(drag.item).toBe(item);
      expect(item.getAttribute("draggable")).toBe("true");
      item.setAttribute("draggable", "false");
      release = drag.release;
    }
    item.style.setProperty("will-change", "opacity", "important");
    if (phase === "release") release!(); else state.loading.value = true;
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(phase === "release" ? 1 : 0);
    expect(item.isConnected).toBe(true);
    expect({ draggable: item.getAttribute("draggable"), willChange: item.style.willChange, priority: item.style.getPropertyPriority("will-change") })
      .toEqual({ draggable: phase === "pending" ? "true" : "false", willChange: "opacity", priority: "important" });
  });

  it.each((["row", "column"] as const).flatMap(kind => (["draggable", "will-change", "remove"] as const).flatMap(property => [false, true].map(release => ({ kind, property, release })))))("DND04-R4 restores untouched source properties independently ($kind, $property, release=$release)", async ({ kind, property, release }) => {
    const state = await fixture(kind);
    const item = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element as HTMLElement;
    item.setAttribute("draggable", "custom");
    item.style.setProperty("will-change", "contents", "important");
    const drag = await state.start();
    if (property === "draggable") item.setAttribute("draggable", "false");
    else if (property === "will-change") item.style.setProperty("will-change", "opacity");
    else { item.removeAttribute("draggable"); item.style.removeProperty("will-change"); }
    if (release) drag.release(); else state.loading.value = true;
    await flushPromises();
    expect(item.getAttribute("draggable")).toBe(property === "draggable" ? "false" : property === "remove" ? null : "custom");
    expect(item.style.getPropertyValue("will-change")).toBe(property === "will-change" ? "opacity" : property === "remove" ? "" : "contents");
    expect(item.style.getPropertyPriority("will-change")).toBe(property === "draggable" ? "important" : "");
    expect(state.onReorder).toHaveBeenCalledTimes(release ? 1 : 0);
  });

  it.each([false, true])("DND05-R3 certifies late attachment only after an actual body patch (pending patch=%s)", async pendingPatch => {
    const table = ref<any>(null);
    const attached = ref<any>(null);
    const rows = ref(records());
    const onReorder = vi.fn();
    let controller: ReturnType<typeof useRowDrag>;
    const wrapper = mount(defineComponent({ setup () {
      controller = useRowDrag(attached, { onReorder });
      return () => h(Vuetable, { ref: table, apiMode: false, data: rows.value, fields: ["__handle", "a", "b"] });
    } }), { attachTo: document.body });
    await flushPromises();
    controller!.refresh();
    const attempt = Promise.resolve().then(() => {
      const first = wrapper.find("tbody tr[item-index]");
      expect(first.text()).toContain("A0");
      return controller!.move(0, 1);
    });
    if (pendingPatch) rows.value.reverse();
    attached.value = table.value;
    const staleAccepted = await attempt;
    const staleIds = onReorder.mock.calls.map(([event]) => event.id);
    await flushPromises();
    expect(wrapper.find("tbody tr[item-index]").text()).toContain(pendingPatch ? "A5" : "A0");
    expect(controller!.ready.value).toBe(true);
    expect(controller!.move(0, 1)).toBe(true);
    expect({ staleAccepted, staleIds }).toEqual({ staleAccepted: false, staleIds: [] });
  });

  it.each((["row", "column"] as const).flatMap(kind => (["native-release", "active-cancel", "pending-cancel"] as const).map(ending => ({ kind, ending }))))("DND04-R3 preserves DOM ownership on $kind $ending", async ({ kind, ending }) => {
    const state = await fixture(kind);
    const item = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element as HTMLElement;
    const cell = kind === "row" ? item.lastElementChild! : item;
    const image = document.createElement("img");
    const widget = document.createElement("span");
    const removed = document.createElement("span");
    const untouched = document.createElement("img");
    for (const child of [image, widget, removed, untouched]) { child.setAttribute("draggable", "true"); cell.appendChild(child); }
    let release: (() => void) | undefined;
    if (ending === "pending-cancel") {
      const handle = item.querySelector("button")!;
      const touch = { identifier: 7, clientX: 10, clientY: 10, target: handle };
      const event = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: [touch] }, changedTouches: { value: [touch] } });
      handle.dispatchEvent(event);
    } else release = (await state.start()).release;
    image.setAttribute("draggable", "false");
    widget.setAttribute("draggable", "false");
    removed.removeAttribute("draggable");
    if (ending === "native-release") release!(); else state.loading.value = true;
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(ending === "native-release" ? 1 : 0);
    expect([image, widget, removed, untouched].every(node => node.isConnected)).toBe(true);
    expect([image, widget, removed, untouched].map(node => node.getAttribute("draggable"))).toEqual(["false", "false", null, "true"]);
  });

  it.each(["row", "column"] as const)("DND03/04-R2 preserves consumer edits before choose on %s release", async kind => {
    const state = await fixture(kind);
    const item = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element;
    const image = document.createElement("img");
    image.setAttribute("draggable", "true");
    item.lastElementChild!.appendChild(image);
    const handle = item.querySelector("button")!;
    const touch = { identifier: 7, clientX: 10, clientY: 10, target: handle };
    for (const type of ["touchstart", "touchend"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: type === "touchstart" ? [touch] : [] }, changedTouches: { value: [touch] } });
      handle.dispatchEvent(event);
      if (type === "touchstart") image.setAttribute("draggable", "false");
    }
    await flushPromises();
    expect(image.getAttribute("draggable")).toBe("false");
  });

  it.each(["row", "column"] as const)("DND04-R1 preserves later consumer edits during native %s dragging", async kind => {
    const state = await fixture(kind);
    const cell = state.wrapper.find(kind === "row" ? "tbody tr[item-index] td:last-child" : "thead tr:last-child th").element;
    const image = document.createElement("img");
    const widget = document.createElement("span");
    for (const child of [image, widget]) { child.setAttribute("draggable", "true"); cell.appendChild(child); }
    const drag = await state.start();
    image.setAttribute("draggable", "false");
    widget.setAttribute("draggable", "false");
    drag.release();
    await flushPromises();
    expect([image.getAttribute("draggable"), widget.getAttribute("draggable")]).toEqual(["false", "false"]);
  });

  it.each((["row", "column"] as const).flatMap(kind => ["touch-primary", "touch-secondary", "native-mouse"].map(input => ({ kind, input }))))(
    "DND01-R1 validates pointer identity and preserves native release for $kind $input", async ({ kind, input }) => {
      const descriptor = Object.getOwnPropertyDescriptor(window, "PointerEvent");
      Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent });
      try {
        const state = await fixture(kind, true);
        const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
        const cells = Array.from(root.children) as HTMLElement[];
        const driver = Sortable.get(root);
        expect(driver.options.supportPointer).toBe(true);
        const rect = (left: number, top: number, width: number, height: number) => ({
          left, right: left + width, top, bottom: top + height, width, height, x: left, y: top, toJSON () {}
        }) as DOMRect;
        cells.forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(
          kind === "row" ? rect(0, 40 * index, 300, 40) : rect(100 * index, 0, 100, 40)));
        vi.spyOn(root, "getBoundingClientRect").mockReturnValue(kind === "row" ? rect(0, 0, 300, 240) : rect(0, 0, 300, 40));
        vi.spyOn(state.wrapper.find(".vuetable-body-wrapper").element, "getBoundingClientRect").mockReturnValue(rect(0, 0, 300, 240));
        Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (clientX: number, clientY: number) => cells.find(cell => {
          const bounds = cell.getBoundingClientRect();
          return clientX >= bounds.left && clientX < bounds.right && clientY >= bounds.top && clientY < bounds.bottom;
        }) || document.body });
        const fire = (target: Element, type: string, pointerId: number, clientX: number, clientY: number) => {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
          if (type.startsWith("pointer")) Object.defineProperties(event, {
            pointerType: { value: input === "native-mouse" ? "mouse" : "touch" }, pointerId: { value: pointerId }, isPrimary: { value: pointerId === 1 }
          });
          if (type === "dragstart") Object.defineProperty(event, "dataTransfer", { value: { setData: vi.fn(), setDragImage: vi.fn() } });
          target.dispatchEvent(event);
        };
        const clientX = kind === "row" ? 50 : 275;
        const clientY = kind === "row" ? 225 : 20;
        fire(cells[0].querySelector("button")!, "pointerdown", 1, 10, 10);
        if (input === "native-mouse") fire(cells[0], "dragstart", 1, 10, 10);
        else {
          await new Promise(resolve => setTimeout(resolve, 175));
          fire(cells[0], "pointermove", 1, clientX, clientY);
        }
        await vi.waitFor(() => expect(Sortable.active).toBe(driver), { interval: 5 });
        fire(cells[0], input === "native-mouse" ? "dragover" : "pointermove", 1, clientX, clientY);
        if (input === "touch-secondary") {
          fire(cells.at(-1)!, "pointerdown", 2, clientX, clientY);
          cells[0].setAttribute("draggable", "true");
          cells[0].style.setProperty("will-change", "opacity", "important");
        }
        fire(cells.at(-1)!, input === "native-mouse" ? "drop" : "pointerup", input === "touch-secondary" ? 2 : 1, clientX, clientY);
        expect(state.onReorder).toHaveBeenCalledTimes(input === "touch-secondary" ? 0 : 1);
        if (input === "touch-secondary") {
          await flushPromises();
          expect(Sortable.active).toBeFalsy();
          expect([cells[0].getAttribute("draggable"), cells[0].style.willChange, cells[0].style.getPropertyPriority("will-change")]).toEqual(["true", "opacity", "important"]);
        }
      } finally {
        if (descriptor) Object.defineProperty(window, "PointerEvent", descriptor);
        else delete (window as any).PointerEvent;
      }
    }
  );

  it.each(["row", "column"] as const)("DND04-R1 successful native finish preserves authored draggable %s", async kind => {
    const state = await fixture(kind);
    const cell = state.wrapper.find(kind === "row" ? "tbody tr[item-index] td:last-child" : "thead tr:last-child th").element;
    const image = document.createElement("img");
    image.setAttribute("draggable", "true");
    cell.appendChild(image);
    const drag = await state.start();
    drag.release();
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(image.isConnected).toBe(true);
    expect(image.getAttribute("draggable")).toBe("true");
  });

  it.each((["row", "column"] as const).flatMap(kind => ["touchend", "touchcancel"].map(release => ({ kind, release })) ))(
    "DND03/04-R2 short $kind $release does not roll back later consumer edits on idle loading", async ({ kind, release }) => {
      const state = await fixture(kind);
      const item = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element as HTMLElement;
      const child = document.createElement("span");
      item.lastElementChild!.appendChild(child);
      const handle = item.querySelector("button")!;
      const touch = { identifier: 7, clientX: 10, clientY: 10, target: handle };
      for (const type of ["touchstart", release]) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, { touches: { value: type === "touchstart" ? [touch] : [] }, changedTouches: { value: [touch] } });
        handle.dispatchEvent(event);
      }
      await flushPromises();
      expect(Sortable.active).toBeFalsy();
      child.setAttribute("draggable", "true");
      item.style.willChange = "opacity";
      state.loading.value = true;
      await flushPromises();
      expect({ attribute: child.getAttribute("draggable"), style: item.style.willChange }).toEqual({ attribute: "true", style: "opacity" });
    }
  );

  it("DND05-R1 queued refresh cannot recertify a stale row", async () => {
    const state = await fixture("row", true);
    const first = state.wrapper.find("tbody tr[item-index]");
    state.controller.refresh();
    let renderedText = "";
    const action = Promise.resolve().then(() => {
      renderedText = first.text();
      first.find("button").element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, altKey: true, key: "ArrowDown" }));
    });
    state.rows.value.reverse();
    await action;
    expect(renderedText).toContain("A0");
    expect(state.onReorder).not.toHaveBeenCalled();
  });
  it.each(["row", "column"] as const)("DND01 releases only the initiating touch using changedTouches for %s", async kind => {
    const state = await fixture(kind, true);
    const drag = await state.start(true, true);
    const bounds = drag.cells.at(-1)!.getBoundingClientRect();
    const release = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperties(release, {
      touches: { value: [{ identifier: 2, clientX: 900, clientY: 700, target: document.body }] },
      changedTouches: { value: [{ identifier: 1, clientX: bounds.right - 10, clientY: bounds.bottom - 5, target: drag.item }] }
    });
    drag.item.dispatchEvent(release);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: 0, newIndex: kind === "row" ? 5 : 2 });
  });

  it.each(["row", "column"] as const)("DND03 restores pregesture source state and DND04 exact draggable values for %s", async kind => {
    const state = await fixture(kind);
    const source = state.wrapper.find(kind === "row" ? "tbody tr[item-index]" : "thead tr:last-child th").element as HTMLElement;
    source.setAttribute("draggable", "false");
    source.classList.add("sortable-chosen");
    source.style.setProperty("will-change", "opacity", "important");
    const children = ["true", "false", "", "custom", null].map(value => {
      const child = document.createElement("img");
      if (value !== null) child.setAttribute("draggable", value);
      source.lastElementChild!.appendChild(child);
      return child;
    });
    const drag = await state.start();
    state.controller.cancel();
    await flushPromises();
    expect(drag.item).toBe(source);
    expect(source.getAttribute("draggable")).toBe("false");
    expect(source.classList.contains("sortable-chosen")).toBe(true);
    expect(source.classList.contains("sortable-ghost")).toBe(false);
    expect(source.style.getPropertyValue("will-change")).toBe("opacity");
    expect(source.style.getPropertyPriority("will-change")).toBe("important");
    expect(children.map(child => child.getAttribute("draggable"))).toEqual(["true", "false", "", "custom", null]);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("DND05 rejects stale index proposals and resumes after the row patch", async () => {
    const state = await fixture("row", true);
    state.rows.value.reverse();
    expect(state.controller.move(0, 1)).toBe(false);
    await flushPromises();
    expect(state.wrapper.find("tbody tr[item-index]").text()).toContain("A5");
    state.wrapper.find("tbody tr[item-index] button").element.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowDown", altKey: true, bubbles: true, cancelable: true
    }));
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0].id).toBe(6);
  });

  it.each([true, false].flatMap(controlled => ["vuetable-field-", "custom__field-"].map(prefix => ({ controlled, prefix }))))(
    "DND06 round trips canonical identities controlled=$controlled prefix=$prefix", async ({ controlled, prefix }) => {
      const state = await fixture("column", true);
      state.fields.value = ["a__b__c", "other", "last"];
      state.props.value = { fieldPrefix: prefix, ...(controlled ? { columnOrder: [] } : {}) };
      await flushPromises();
      expect(state.controller.move(2, 0)).toBe(true);
      await flushPromises();
      const canonical = state.onReorder.mock.calls[0][0].order;
      expect(state.table.value.tableFields.map(field => field.name)).toEqual(canonical);
      expect(state.controller.ready.value).toBe(true);
      if (controlled) {
        state.props.value.columnOrder = ["other", "a__b__c", "last"];
        await flushPromises();
        expect(state.table.value.tableFields.map(field => field.name)).toEqual(["other", `a${prefix}b__c`, "last"]);
      }
    }
  );

  it.each(["left", "right"])("DND07 does not cross a hidden fixed-%s field", async fixed => {
    const state = await fixture("column", true);
    state.fields.value = ["a", { name: "pinned", visible: false, fixed }, "b"];
    state.props.value.fixedMode = "in-place";
    await flushPromises();
    expect(state.controller.move(0, 2)).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("DND08 keeps the first claim while paused and lets a duplicate retry after detach", async () => {
    const table = ref<any>(null);
    const attached = ref(true);
    const paused = ref(false);
    const controllers: ReturnType<typeof useRowDrag>[] = [];
    const controller = defineComponent({ setup () {
      controllers.push(useRowDrag(table, { loading: paused, onReorder: vi.fn() }));
      return () => null;
    } });
    const rows = records();
    const fields = ["__handle", "a"];
    const host = mount(defineComponent({ setup: () => () => h("div", [
      h(Vuetable, { ref: table, apiMode: false, data: rows, fields }),
      attached.value ? h(controller, { key: "first" }) : null,
      h(controller, { key: "second" })
    ]) }), { attachTo: document.body });
    await flushPromises();
    expect(controllers.map(current => current.ready.value)).toEqual([true, false]);
    expect(controllers[1].error.value?.message).toMatch(/already.*controller/i);
    expect(controllers[1].move(0, 1)).toBe(false);
    paused.value = true;
    await flushPromises();
    controllers[1].refresh();
    await flushPromises();
    expect(controllers[1].error.value?.message).toMatch(/already.*controller/i);
    attached.value = false;
    await flushPromises();
    paused.value = false;
    controllers[1].refresh();
    await flushPromises();
    expect(controllers[1].ready.value).toBe(true);
    expect(controllers[1].error.value).toBeNull();
    expect(host.findAll("td.vuetable-td-component-handle button")).toHaveLength(rows.length);
    host.unmount();
    expect(host.element.querySelectorAll("button")).toHaveLength(0);
  });

  it.each(["row", "column"] as const)("DND03 cancel source state %s", async kind => {
    const state = await fixture(kind);
    const drag = await state.start(false, false);
    state.loading.value = true;
    await flushPromises();
    state.loading.value = false;
    await flushPromises();
    expect(drag.item.isConnected).toBe(true);
    expect(state.controller.ready.value).toBe(true);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect({ chosen: drag.item.classList.contains("sortable-chosen"), ghost: drag.item.classList.contains("sortable-ghost"), willChange: drag.item.style.willChange })
      .toEqual({ chosen: false, ghost: false, willChange: "" });
  });

  it.each(["row", "column"] as const)("DND01 original touch not released %s", async kind => {
    const state = await fixture(kind, true);
    const drag = await state.start(true, true);
    const rect = drag.cells.at(-1)!.getBoundingClientRect();
    const primary = { identifier: 1, clientX: rect.right - 10, clientY: rect.bottom - 5, target: drag.item };
    const secondary = { identifier: 2, clientX: 900, clientY: 700, target: document.body };
    const add = new Event("touchstart", { bubbles: true, cancelable: true });
    Object.defineProperties(add, { touches: { value: [primary, secondary] }, changedTouches: { value: [secondary] } });
    document.body.dispatchEvent(add);
    const release = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperties(release, { touches: { value: [primary] }, changedTouches: { value: [secondary] } });
    document.body.dispatchEvent(release);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["row", "column"] as const)("DND04 preserve consumer draggable attribute across loading %s", async kind => {
    const state = await fixture(kind);
    const own = state.wrapper.find(kind === "row" ? "tbody tr[item-index] td:last-child" : "thead tr:last-child th:last-child").element;
    const child = document.createElement("span");
    child.draggable = true;
    own.appendChild(child);
    state.loading.value = true;
    await flushPromises();
    state.loading.value = false;
    await flushPromises();
    expect(child.isConnected).toBe(true);
    expect(child.getAttribute("draggable")).toBe("true");
  });

  it("DND05 stale keyboard row before in-place data render", async () => {
    const state = await fixture("row", true);
    const first = state.wrapper.find("tbody tr[item-index]");
    expect(first.text()).toContain("A0");
    state.rows.value.reverse();
    first.find("button").element.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("DND06 canonical round trip", async () => {
    const state = await fixture("column", true);
    state.fields.value = ["a__b__c", "other", "last"];
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(2, 0)).toBe(true);
    await flushPromises();
    expect(state.table.value.tableFields.map(field => field.name)).toEqual(state.onReorder.mock.calls[0][0].order);
  });

  it("DND07 hidden fixed column barrier", async () => {
    const state = await fixture("column", true);
    state.fields.value = ["a", { name: "pinned", visible: false, fixed: "left" }, "b"];
    state.props.value.fixedMode = "in-place";
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    const moved = state.controller.move(0, 2);
    await flushPromises();
    state.fields.value[1].visible = true;
    await flushPromises();
    expect({ moved, final: state.table.value.tableFields.map(field => field.name) }).toEqual({ moved: false, final: ["a", "pinned", "b"] });
  });

  it("DND08 two row controllers detach in attach order", async () => {
    const rows = records();
    const fields = ["__handle", "a"];
    const table = ref(null);
    const firstDisabled = ref(false);
    const secondDisabled = ref(false);
    let first: ReturnType<typeof useRowDrag>;
    let second: ReturnType<typeof useRowDrag>;
    const host = mount(defineComponent({ setup () {
      first = useRowDrag(table, { disabled: firstDisabled, onReorder: vi.fn() });
      second = useRowDrag(table, { disabled: secondDisabled, onReorder: vi.fn() });
      return () => h(Vuetable, { ref: table, apiMode: false, data: rows, fields });
    } }), { attachTo: document.body });
    await flushPromises();
    const selector = "td.vuetable-td-component-handle button";
    expect(host.findAll(selector)).toHaveLength(rows.length);
    firstDisabled.value = true;
    await flushPromises();
    secondDisabled.value = true;
    await flushPromises();
    expect(host.findAll(selector)).toHaveLength(0);
    expect([first!.ready.value, second!.ready.value]).toEqual([false, false]);
  });

  it.each(["row", "column"] as const)("DND03 late native dragend after cancel %s", async kind => {
    const state = await fixture(kind, true);
    const old = await state.start();
    state.loading.value = true;
    await flushPromises();
    state.loading.value = false;
    await flushPromises();
    const fresh = await state.start(false, false, 1);
    const uncaught = vi.fn((event: ErrorEvent) => event.preventDefault());
    window.addEventListener("error", uncaught);
    try { old.item.dispatchEvent(new Event("dragend", { bubbles: true, cancelable: true })); }
    finally { window.removeEventListener("error", uncaught); }
    expect(uncaught).not.toHaveBeenCalled();
    const stillActive = Sortable.active === fresh.driver;
    fresh.release();
    await flushPromises();
    expect({ stillActive, proposals: state.onReorder.mock.calls.length }).toEqual({ stillActive: true, proposals: 1 });
  });
  it.each(["native", "fallback", "touch"].flatMap(engine => [1, 40, 79].flatMap(grab => [false, true].map(reverse => ({ engine, grab, reverse }))))) (
    "uses translated row edges with $engine at grab=$grab reverse=$reverse without moving DOM before release", async ({ engine, grab, reverse }) => {
      const state = await fixture("row", true);
      const sourceIndex = reverse ? 2 : 0;
      const drag = await state.start(engine !== "native", engine === "touch", sourceIndex, { heights: reverse ? [40, 20, 80, 40, 40, 40] : [80, 20, 40, 40, 40, 40], grab });
      const initialY = (reverse ? 60 : 0) + grab;
      const direction = reverse ? -1 : 1;
      const moveType = engine === "touch" ? "touchmove" : engine === "native" ? "dragover" : "mousemove";
      drag.dispatch(drag.item, moveType, 100, initialY + direction * 9);
      const marker = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
      expect(marker.style.display).toBe("none");
      drag.dispatch(drag.item, moveType, 100, initialY + direction * 10);
      expect(marker.style.display).toBe("block");
      expect(marker.style.top).toBe(reverse ? "40px" : "100px");
      drag.stable();
      expect(state.onReorder).not.toHaveBeenCalled();
      drag.dispatch(drag.item, engine === "touch" ? "touchend" : engine === "native" ? "drop" : "mouseup", 100, initialY + direction * 10);
      expect(state.onReorder).toHaveBeenCalledTimes(1);
      expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: sourceIndex, newIndex: 1 });
      expect(Sortable.active).toBeNull();
      expect(Sortable.ghost).toBeNull();
      expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
      await flushPromises();
      expect(state.rows.value.map(row => row.id)).toEqual(reverse ? [1, 3, 2, 4, 5, 6] : [2, 1, 3, 4, 5, 6]);
    });

  it.each([false, true].flatMap(touch => [false, true].map(accept => ({ touch, accept }))))("BODY-DROP-FALLBACK-01 keeps a hidden real fallback clone out of header columns (touch=$touch, accept=$accept)", async ({ touch, accept }) => {
    const state = await fixture("column", accept);
    const drag = await state.start(true, touch);
    const clone = drag.root.querySelector<HTMLElement>(".vuetable-column-drag-fallback")!;
    expect(clone).not.toBeNull();
    expect(clone.parentElement).toBe(drag.root);
    expect(getComputedStyle(clone).visibility).toBe("hidden");
    expect(getComputedStyle(clone).display).not.toBe("none");
    expect(drag.root.children).toHaveLength(drag.cells.length + 1);
    drag.move(1);
    const marker = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(marker.style.display).toBe("block");
    expect(marker.style.left).toBe("300px");
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("allowed");
    drag.stable();
    expect(state.onReorder).not.toHaveBeenCalled();
    drag.release();
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0].order).toEqual(["b", "c", "a"]);
    expect(state.table.value.tableFields.map((field: any) => field.name)).toEqual(accept ? ["b", "c", "a"] : ["a", "b", "c"]);
    expect(clone.isConnected).toBe(false);
    expect(document.querySelectorAll(".vuetable-column-drag-fallback, .vuetable-dnd-insertion-marker, .vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style], .vuetable-dnd-source")).toHaveLength(0);
    expect(Sortable.active).toBeNull();
    expect(Sortable.ghost).toBeNull();
    expect(Sortable.clone).toBeNull();
    expect(state.wrapper.findAll("thead tr:last-child > th:not(.vuetable-th-gutter)")).toHaveLength(3);
  });

  it.each(["native", "fallback", "touch"].flatMap(engine => ["body", "footer"].flatMap(area => [false, true].map(backward => ({ engine, area, backward })))))("drops whole columns over own $area using $engine (backward=$backward), including the first business leading half", async ({ engine, area, backward }) => {
    const state = await fixture("column");
    state.fields.value = ["__handle", "__checkbox", "a", "b", "c"];
    state.props.value.groupBy = null;
    await flushPromises();
    const footer = (state.wrapper.find("table").element as HTMLTableElement).createTFoot().insertRow();
    ["", "", "A total", "B total", "C total"].forEach(text => { footer.insertCell().textContent = text; });
    const drag = await state.start(engine !== "native", engine === "touch", backward ? 4 : 2);
    const target = area === "body" ? state.wrapper.findAll("tbody > tr[item-index]")[1].element.children[backward ? 2 : 4] : footer.children[backward ? 2 : 4];
    const bounds = target.getBoundingClientRect();
    const clientX = backward ? bounds.left + 25 : bounds.right - 25;
    const clientY = bounds.top + 10;
    const before = state.wrapper.findAll("tbody > tr[item-index] > td").map(cell => cell.element);
    const hover = drag.dispatch(target, engine === "touch" ? "touchmove" : engine === "fallback" ? "mousemove" : "dragover", clientX, clientY);
    if (engine === "native") expect(hover.defaultPrevented).toBe(true);
    drag.stable();
    expect(state.onReorder).not.toHaveBeenCalled();
    const marker = document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!;
    expect(marker.style.display).toBe("block");
    expect(marker.style.height).toBe("320px");
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("allowed");
    drag.dispatch(target, engine === "touch" ? "touchend" : engine === "fallback" ? "mouseup" : "drop", clientX, clientY);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0].order.slice(2)).toEqual(backward ? ["c", "a", "b"] : ["b", "c", "a"]);
    expect(state.wrapper.findAll("tbody > tr[item-index] > td").map(cell => cell.element)).toEqual(before);
    expect(document.querySelector(".vuetable-column-drag-preview, .vuetable-dnd-insertion-marker")).toBeNull();
  });

  it.each(["native", "fallback", "touch"].flatMap(engine => ["service", "gutter", "nested", "span", "rowspan", "outside", "fixed", "group"].map(obstacle => ({ engine, obstacle }))))("rejects forbidden column body/footer target: $obstacle using $engine", async ({ engine, obstacle }) => {
    const state = await fixture("column");
    state.fields.value = ["__handle", "__checkbox", { name: "a", group: "X" }, { name: "b", group: obstacle === "group" ? "Y" : "X", fixed: obstacle === "fixed" ? "right" : undefined }, { name: "c", group: "X" }];
    state.props.value.fixedMode = "in-place";
    await flushPromises();
    const drag = await state.start(engine !== "native", engine === "touch", 4);
    const rows = state.wrapper.findAll("tbody > tr[item-index]");
    let target: Element = rows[1].element.children[obstacle === "service" ? 1 : 3];
    let clientX = obstacle === "service" ? 175 : 375;
    const clientY = 90;
    if (obstacle === "span") target.setAttribute("colspan", "2");
    if (obstacle === "rowspan") rows[0].element.children[0].setAttribute("rowspan", "2");
    if (obstacle === "gutter") { target.classList.add("vuetable-th-gutter"); }
    if (obstacle === "nested") {
      target.innerHTML = "<table><tbody><tr><td>Nested</td></tr></tbody></table>";
      target = target.querySelector("td")!;
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
    }
    if (obstacle === "outside") { target = document.body; clientX = 600; }
    const hover = drag.dispatch(target, engine === "touch" ? "touchmove" : engine === "fallback" ? "mousemove" : "dragover", clientX, clientY);
    if (engine === "native") expect(hover.defaultPrevented).toBe(false);
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("none");
    expect(document.querySelector(".vuetable-column-drag-preview")?.getAttribute("data-drop-state")).toBe("forbidden");
    drag.dispatch(target, engine === "touch" ? "touchend" : engine === "fallback" ? "mouseup" : "drop", clientX, clientY);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
  });

  it("never commits the last body hover on native dragend without an actual drop", async () => {
    const state = await fixture("column");
    const drag = await state.start();
    const target = state.wrapper.findAll("tbody > tr[item-index]")[0].element.children[2];
    drag.dispatch(target, "dragover", 275, 60);
    expect(document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker")!.style.display).toBe("block");
    drag.dispatch(drag.item, "dragend", 275, 60);
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
  });
  it("disposes prepared feedback when a chosen column is released without starting a drag", async () => {
    const state = await fixture("column");
    const button = state.wrapper.find(".vuetable-column-drag-handle").element;
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 }));
    expect(document.querySelector("[data-vuetable-column-drag-image]")).not.toBeNull();
    expect(document.querySelector("[data-vuetable-column-drag-style]")).not.toBeNull();
    expect(document.querySelector(".vuetable-column-drag-preview")).toBeNull();
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 10, clientY: 10 }));
    await flushPromises();
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
    expect(state.onReorder).not.toHaveBeenCalled();
    const next = await state.start();
    next.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("disposes the column preview when another table tears down its driver", async () => {
    const other = await fixture("row");
    const state = await fixture("column");
    const drag = await state.start();
    expect(document.querySelector(".vuetable-column-drag-preview")).not.toBeNull();
    expect(other.controller.ready.value).toBe(true);
    expect(Sortable.get(other.wrapper.find("tbody").element)).toBeDefined();
    other.wrapper.unmount();
    await flushPromises();
    drag.release();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
    const next = await state.start();
    next.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it.each(["native", "fallback", "touch"])("previews the complete column with the %s engine without moving or hiding source cells", async engine => {
    const state = await fixture("column");
    const footer = (state.wrapper.find("table").element as HTMLTableElement).createTFoot().insertRow();
    ["A total", "B total", "C total"].forEach(text => { footer.insertCell().textContent = text; });
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const drag = await state.start(engine !== "native", engine === "touch");
    const preview = document.querySelector<HTMLElement>(".vuetable-column-drag-preview");
    expect(preview).not.toBeNull();
    expect(preview!.querySelectorAll("th, td")).toHaveLength(8);
    expect(preview!.textContent).toContain("A0");
    expect(preview!.textContent).toContain("A5");
    expect(preview!.textContent).toContain("A total");
    expect(preview!.style.left).toBe("265px");
    expect(drag.initialPreviewLeft).toBe(engine === "native" ? "0px" : "265px");
    expect(preview!.style.top).toBe("0px");
    drag.move(1);
    expect(preview!.style.left).toBe("165px");
    drag.stable();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(getComputedStyle(drag.item).visibility).not.toBe("hidden");
    if (engine === "native") {
      expect(drag.transfer.setData).toHaveBeenCalledWith("Text", drag.item.textContent);
      expect(drag.transfer.setDragImage).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 0, 0);
      expect(drag.driver.options.forceFallback).toBe(false);
    } else {
      expect(Sortable.ghost.classList.contains("vuetable-column-drag-fallback")).toBe(true);
      expect(getComputedStyle(Sortable.ghost).visibility).toBe("hidden");
    }
    drag.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
    add.mock.calls.filter(([name]) => name === "scroll" || name === "resize").forEach(([name, listener, options]) => {
      expect(remove.mock.calls.some(([removedName, removedListener, removedOptions]) => removedName === name && removedListener === listener && removedOptions === options)).toBe(true);
    });
  });

  it.each([false, true])("cleans whole-column feedback on Escape and outside release, then recovers (fallback=%s)", async fallback => {
    const state = await fixture("column");
    const first = await state.start(fallback);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    first.release();
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
    const second = await state.start(fallback);
    document.body.dispatchEvent(new MouseEvent(fallback ? "mouseup" : "drop", { bubbles: true, clientX: 500, clientY: 500 }));
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
    second.stable();
    const third = await state.start(fallback);
    third.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });
  it.each(["row", "column"] as const)("keeps %s stable through actual native dragover and commits exactly once", async kind => {
    const state = await fixture(kind, true);
    const drag = await state.start();
    const body = state.wrapper.find("tbody").element;
    const bodyNodes = Array.from(body.childNodes);
    expect(drag.driver.options.sort).toBe(false);
    expect(drag.driver.options.forceFallback).toBe(false);
    for (let count = 0; count < 60; count++) {
      drag.move(1 + count % (drag.cells.length - 1), count % 2 === 0);
      drag.stable();
      if (kind === "column") expect(Array.from(body.childNodes)).toEqual(bodyNodes);
      expect(state.onReorder).not.toHaveBeenCalled();
    }
    document.dispatchEvent(new Event("pointercancel"));
    expect(Sortable.active).toBe(drag.driver);
    drag.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(Sortable.active).toBeNull();
    drag.driver.options.onEnd({ item: drag.item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(kind === "row" ? state.rows.value.map(row => row.id) : state.table.value.tableFields.map((field: any) => field.name)).toEqual(kind === "row" ? [2, 3, 4, 5, 6, 1] : ["b", "c", "a"]);
  });

  it.each(["row", "column"] as const)("uses genuine fallback pointer movement for %s without moving targets", async kind => {
    const state = await fixture(kind);
    const drag = await state.start(true);
    const body = state.wrapper.find("tbody").element;
    const bodyNodes = Array.from(body.childNodes);
    expect(Sortable.ghost).not.toBeNull();
    for (let count = 0; count < 12; count++) {
      drag.move(count % (drag.cells.length - 1) + 1);
      drag.stable();
      if (kind === "column") expect(Array.from(body.childNodes)).toEqual(bodyNodes);
    }
    drag.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(Sortable.active).toBeNull();
    expect(Sortable.ghost).toBeNull();
    expect(Array.from(drag.root.childNodes)).toEqual(drag.original);
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
  });

  it.each([false, true])("keeps expanded detail style and source row visibility through native/fallback=%s movement", async fallback => {
    const state = await fixture("row");
    const body = state.wrapper.find("tbody").element;
    const detail = document.createElement("tr");
    detail.innerHTML = "<td colspan='3'>Expanded details stay visible</td>";
    detail.style.setProperty("display", "table-row", "important");
    const rows = body.querySelectorAll("tr[item-index]");
    body.insertBefore(detail, rows[1]);
    const drag = await state.start(fallback);
    for (let count = 0; count < 10; count++) {
      drag.move(1 + count % 5);
      drag.stable();
      expect(detail.style.getPropertyValue("display")).toBe("table-row");
      expect(detail.style.getPropertyPriority("display")).toBe("important");
      expect(drag.item.style.display).not.toBe("none");
    }
    drag.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(detail.style.getPropertyValue("display")).toBe("table-row");
    expect(Sortable.active).toBeNull();
  });

  it.each(["row", "column"] as const)("supports delayed touch %s release and touchcancel recovery", async kind => {
    const state = await fixture(kind);
    const first = await state.start(true, true);
    first.stable();
    document.dispatchEvent(new Event("touchcancel", { bubbles: true }));
    expect(Sortable.active).toBeNull();
    first.driver.options.onEnd({ item: first.item });
    expect(state.onReorder).not.toHaveBeenCalled();
    const second = await state.start(true, true);
    second.stable();
    second.release();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(Sortable.active).toBeNull();
  });

  it.each(["row", "column"] as const)("repeats %s replacements and invalidations with no stale commits or retained gesture listeners", async kind => {
    const state = await fixture(kind);
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    const operations = kind === "row" ? ["replace", "filter", "manager", "sort", "loading", "disabled", "remount", "refresh", "request", "revision"]
      : ["replace", "hide", "pin", "order", "group", "loading", "disabled", "remount", "refresh", "request"];
    for (let round = 0; round < 3; round++) {
      for (const operation of operations) {
        const drag = await state.start(round % 2 === 1);
        for (let move = 0; move < 8; move++) drag.move(1 + move % (drag.cells.length - 1));
        drag.stable();
        const calls = state.onReorder.mock.calls.length;
        if (operation === "replace" || operation === "request") state.rows.value = records().map(row => ({ ...row, a: `request-${round}-${row.id}` }));
        if (operation === "replace" && kind === "column") state.fields.value = definitions();
        if (operation === "filter") state.rows.value = state.rows.value.slice(0, 3);
        if (operation === "manager") state.props.value.dataManager = (data: any[]) => data;
        if (operation === "sort") state.props.value.sortOrder = [{ field: "a", direction: "desc" }];
        if (operation === "loading") state.loading.value = true;
        if (operation === "disabled") state.disabled.value = true;
        if (operation === "remount") state.key.value++;
        if (operation === "refresh") state.controller.refresh();
        if (operation === "revision") state.table.value.bodyRevision++;
        if (operation === "hide") state.fields.value[1].visible = false;
        if (operation === "pin") state.fields.value[1].fixed = "left";
        if (operation === "order") state.props.value.columnOrder = ["c", "b", "a"];
        if (operation === "group") state.fields.value[1].group = "Y";
        await flushPromises();
        drag.release();
        drag.driver.options.onEnd({ item: drag.item });
        await flushPromises();
        expect(state.onReorder).toHaveBeenCalledTimes(calls);
        expect(Sortable.active).toBeNull();
        expect(Sortable.dragged).toBeNull();
        expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
        expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
        expect(state.wrapper.find(".vuetable-dnd-source").exists()).toBe(false);
        const rendered = state.wrapper.findAll("tbody > tr[item-index]");
        expect(rendered.map(row => row.attributes("item-index"))).toEqual(state.table.value.tableData.map((_row: unknown, index: number) => String(index)));
        expect(state.wrapper.findAll("thead tr:last-child > th:not(.vuetable-th-gutter)")).toHaveLength(state.table.value.tableFields.filter((field: any) => field.visible).length);
        expect(new Set(state.rows.value.map(row => row.id)).size).toBe(state.rows.value.length);
        expect(new Set(state.table.value.tableFields.map((field: any) => field.name)).size).toBe(state.table.value.tableFields.length);
        state.disabled.value = false;
        state.loading.value = false;
        state.rows.value = records();
        state.fields.value = kind === "row" ? ["__handle", "a", "b"] : definitions();
        state.props.value = { columnOrder: [], groupBy: kind === "column" ? "group" : null };
        await flushPromises();
        const next = await state.start();
        next.release();
        expect(state.onReorder).toHaveBeenCalledTimes(calls + 1);
        await flushPromises();
        const registered = add.mock.calls.filter(call => call[2] === true);
        const removed = remove.mock.calls.filter(call => call[2] === true);
        registered.forEach(([name, listener]) => {
          expect(removed.some(([removedName, removedListener]) => removedName === name && removedListener === listener)).toBe(true);
        });
      }
    }
    const final = await state.start();
    state.wrapper.unmount();
    await nextTick();
    final.release();
    expect(Sortable.active).toBeNull();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    expect(document.querySelector(".vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style]")).toBeNull();
  });
});
