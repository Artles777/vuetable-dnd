import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref, toRaw } from "vue";
// @ts-ignore
import Sortable from "sortablejs";
import { afterEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { useRowDrag } from "../src/dnd";
import { columnInsertionCandidate, insertionCandidate } from "../src/dnd/insertionGesture";

enableAutoUnmount(afterEach);
afterEach(() => {
  Sortable.active?._onDrop(new MouseEvent("mouseup"));
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("style");
  document.body.removeAttribute("style");
});

type Row = { id: number; name: string; locked?: boolean };
const records = (count = 3): Row[] => Array.from({ length: count }, (_value, index) => ({ id: index + 1, name: `row-${index + 1}` }));
const rectangle = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
const mainRows = (body: Element) => Array.from(body.children).filter(row => row.matches("tr[item-index]")) as HTMLElement[];
const mouse = (type: string, clientY: number) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY });

async function fixture (extra: Record<string, any> = {}, options: Record<string, any> = {}, source = records()) {
  const rows = ref<Row[]>(source);
  const props = ref<Record<string, any>>(extra);
  const table = ref<any>(null);
  const disabled = ref(false);
  const loading = ref(false);
  const onReorder = vi.fn();
  let controller!: ReturnType<typeof useRowDrag<Row>>;
  const Controller = defineComponent({ setup () {
    controller = useRowDrag<Row>(table, { onReorder, disabled, loading, ...options });
    return () => null;
  } });
  const wrapper = mount(defineComponent({ setup: () => () => h("div", [
    h(Vuetable, { ref: table, apiMode: false, data: rows.value, fields: ["__handle", "name"], ...props.value }), h(Controller)
  ]) }), { attachTo: document.body, global: { stubs: { transition: false } } });
  await flushPromises();
  const body = wrapper.find("tbody").element as HTMLElement;
  const driver = () => Sortable.get(body);
  const grip = (id: number) => mainRows(body).find(row => row.textContent!.includes(`row-${id}`))!.querySelector("button")!;
  const layout = () => {
    const items = Array.from(body.children).filter(row => row.tagName === "TR");
    items.forEach((row, index) => vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rectangle(0, index * 40, 300, 40)));
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(rectangle(0, 0, 300, items.length * 40));
  };
  const choose = (index = 0) => {
    layout();
    const item = mainRows(body)[index];
    const current = driver();
    const top = item.getBoundingClientRect().top;
    current.options.onChoose({ item, originalEvent: mouse("mousedown", top + 10) });
    current.options.onStart({ item });
    return { item, driver: current };
  };
  const release = (gesture: ReturnType<typeof choose>, index: number, offset = 30) => {
    const target = mainRows(body)[index];
    const top = target.getBoundingClientRect().top;
    target.dispatchEvent(mouse("mousemove", top + offset));
    target.dispatchEvent(mouse("mouseup", top + offset));
    gesture.driver.options.onEnd({ item: gesture.item });
  };
  return { wrapper, rows, props, table, disabled, loading, onReorder, controller, body, driver, grip, layout, choose, release };
}

function press (button: Element, key = "ArrowDown") {
  button.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }));
}

function markup (html: string) {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

describe("viewport-propagated overflow (R1)", () => {
  let root: HTMLElement | undefined;
  afterEach(() => root?.remove());

  function candidate (scrolled: number) {
    root?.remove();
    root = markup("<div class='vuetable-body-wrapper'><table><tbody class='vuetable-body'><tr item-index='0'><td>a</td></tr><tr item-index='1'><td>b</td></tr></tbody></table></div>");
    const body = root.querySelector("tbody")!;
    const rows = Array.from(body.children) as HTMLElement[];
    vi.spyOn(document.documentElement, "getBoundingClientRect").mockReturnValue(rectangle(0, -scrolled, 1000, 3000));
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768);
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(rectangle(0, -scrolled, 1000, 768));
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(rectangle(0, 100, 300, 80));
    rows.forEach((row, index) => vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rectangle(0, 100 + index * 40, 300, 40)));
    return () => insertionCandidate(body, rows, rows[0], "row", { x: 50, y: 175 }, rows[1], { top: 100, bottom: 140, pointerY: 110 });
  }

  it.each(["auto", "scroll", "hidden"])("ignores root overflow %s because it belongs to the viewport", overflow => {
    document.documentElement.style.overflow = overflow;
    expect(candidate(1000)()).toMatchObject({ index: 1 });
  });

  it("ignores body overflow only while it propagates to the viewport", () => {
    document.body.style.overflow = "auto";
    expect(candidate(1000)()).toMatchObject({ index: 1 });
    document.documentElement.style.overflow = "hidden";
    expect(candidate(1000)()).toBeNull();
    expect(candidate(0)()).toMatchObject({ index: 1 });
  });

  it("keeps contained bodies and nested scroll containers as real clips", () => {
    document.body.style.overflow = "auto";
    const native = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation(element => {
      const style = native(element);
      if (element === document.body) Object.defineProperty(style, "contain", { configurable: true, value: "paint" });
      return style;
    });
    expect(candidate(1000)()).toBeNull();
    styles.mockRestore();
    const current = candidate(1000);
    const clip = root!.querySelector<HTMLElement>(".vuetable-body-wrapper")!;
    clip.style.overflow = "auto";
    vi.spyOn(clip, "getBoundingClientRect").mockReturnValue(rectangle(0, 100, 300, 40));
    expect(current()).toBeNull();
  });
});

describe("column insertion after horizontal scrolling (R4)", () => {
  function columns (scrolled: number) {
    const root = markup("<div class='vuetable-head-wrapper'><table><thead><tr><th>a</th><th>b</th><th>c</th><th>d</th></tr></thead></table></div>");
    const header = root.querySelector("tr")!;
    const cells = Array.from(header.children) as HTMLElement[];
    [header, root.firstElementChild!].forEach(element => vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rectangle(-scrolled, 0, 400, 40)));
    cells.forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(rectangle(index * 100 - scrolled, 0, 100, 40)));
    return (sourceIndex: number, pickupScroll: number, clientX: number, grab = 10, lastIndex = 3) => {
      const left = sourceIndex * 100 - pickupScroll;
      const target = cells[Math.floor((clientX + scrolled) / 100)];
      return columnInsertionCandidate(root, header, cells, cells[sourceIndex], { x: clientX, y: 20 }, target,
        { left, right: left + 100, pointerX: left + grab, firstIndex: 0, lastIndex });
    };
  }

  it("derives direction from the scrolled source, keeping the grab offset and segment limits", () => {
    const forward = columns(200);
    expect(forward(0, 0, 10)).toMatchObject({ index: 2 });
    expect(forward(0, 0, 90, 90)).toMatchObject({ index: 2 });
    expect(forward(0, 0, 40, 90)).toMatchObject({ index: 2 });
    expect(forward(0, 0, 39, 90)).toMatchObject({ index: 1 });
    expect(forward(0, 0, 10, 10, 1)).toMatchObject({ index: 1 });
    const backward = columns(0);
    expect(backward(3, 200, 110)).toMatchObject({ index: 1 });
    expect(backward(3, 200, 115)).toMatchObject({ index: 1 });
    expect(backward(1, 0, 110)).toBeNull();
  });
});

describe("watcher complexity and synchronous invalidation (R2)", () => {
  it.each(["fields", "records", "push", "pending", "active"])("bounds bulk %s writes to a constant number of traversals", async phase => {
    const count = 200;
    let reads = 0;
    const source = records(count);
    source.forEach(row => Object.defineProperty(row, "probe", { enumerable: true, configurable: true, get: () => { reads++; return 1; } }));
    const canDrag = vi.fn((row: Row) => !row.locked);
    const state = await fixture({}, { canDrag }, source);
    if (phase === "pending") {
      const item = mainRows(state.body)[0];
      expect(state.driver().options.filter({ target: item.querySelector("button") }, item)).toBe(false);
    }
    if (phase === "active") state.choose();
    reads = 0;
    canDrag.mockClear();
    for (let index = 0; index < count; index++) {
      if (phase === "push") state.rows.value.push({ id: 1000 + index, name: `row-${1000 + index}` });
      else if (phase === "records") state.rows.value[index] = { id: index + 1, name: `next-${index + 1}` };
      else state.rows.value[index].name = `next-${index + 1}`;
    }
    expect(reads).toBeLessThanOrEqual(count * 3);
    expect(canDrag.mock.calls.length).toBeLessThanOrEqual(count * 3);
    await flushPromises();
    expect(canDrag.mock.calls.length).toBeLessThanOrEqual(count * 12);
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(0, 1)).toBe(true);
  });

  it.each(["field", "record", "reverse", "predicate", "detail"])("cancels an active gesture synchronously on an in-place %s change", async change => {
    const allowed = ref(true);
    const state = await fixture({ detailRowComponent: defineComponent({ render: () => h("span", "detail") }) }, { canDrag: () => allowed.value });
    const gesture = state.choose();
    const destroy = vi.spyOn(gesture.driver, "destroy");
    if (change === "field") state.rows.value[2].name = "changed";
    if (change === "record") state.rows.value[2] = { id: 3, name: "row-3" };
    if (change === "reverse") state.rows.value.reverse();
    if (change === "predicate") allowed.value = false;
    if (change === "detail") state.table.value.visibleDetailRows.push(2);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(state.controller.ready.value).toBe(false);
    expect(document.querySelector(".vuetable-dnd-insertion-marker, .vuetable-dnd-source")).toBeNull();
    state.release(gesture, 2);
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
  });

  it.each(["field", "reverse", "replace", "predicate", "loading"])("rejects a stale choose after an accepted filter and a synchronous %s change", async change => {
    const allowed = ref(true);
    const state = await fixture({}, { canDrag: () => allowed.value });
    const filter = () => {
      const item = mainRows(state.body)[0];
      return state.driver().options.filter({ target: item.querySelector("button") }, item);
    };
    expect(filter()).toBe(false);
    if (change === "field") state.rows.value[0].name = "row-1-next";
    if (change === "reverse") state.rows.value.reverse();
    if (change === "replace") state.rows.value[0] = { id: 1, name: "row-1" };
    if (change === "predicate") { allowed.value = false; allowed.value = true; }
    if (change === "loading") { state.loading.value = true; state.loading.value = false; }
    expect(state.controller.ready.value).toBe(false);
    const gesture = state.choose();
    expect(document.querySelector(".vuetable-dnd-insertion-marker")).toBeNull();
    state.release(gesture, 2);
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(filter()).toBe(false);
    state.release(state.choose(), 2);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("lets a delayed choose continue once an unrelated update has rendered", async () => {
    const state = await fixture();
    const item = mainRows(state.body)[0];
    expect(state.driver().options.filter({ target: item.querySelector("button") }, item)).toBe(false);
    state.rows.value[2].name = "row-3-next";
    await flushPromises();
    state.release(state.choose(), 2);
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ id: 1, oldIndex: 0, newIndex: 2 });
  });

  it("reconciles idle predicate and in-place identity changes in one batch", async () => {
    const state = await fixture({}, { canDrag: (row: Row) => !row.locked });
    state.rows.value[1].locked = true;
    await flushPromises();
    expect(mainRows(state.body).map(row => row.querySelector("button")!.disabled)).toEqual([false, true, false]);
    state.rows.value[2].id = 1;
    await flushPromises();
    expect(state.controller.ready.value).toBe(false);
    expect(state.controller.move(0, 1)).toBe(false);
    state.rows.value[2].id = 9;
    await flushPromises();
    expect(state.controller.ready.value).toBe(true);
    expect(state.controller.move(2, 0)).toBe(true);
    expect(state.onReorder.mock.calls[0][0].id).toBe(9);
  });
});

describe("Vue-owned DOM during gestures (R3)", () => {
  const details = () => ({ detailRowComponent: defineComponent({ props: ["rowData"], setup: props => () => h("span", `detail-${props.rowData.id}`) }) });

  it.each(["cancel", "end"])("does not resurrect a detail row whose leave finished during the gesture (%s)", async ending => {
    const state = await fixture(details());
    state.table.value.showDetailRow(3);
    await flushPromises();
    const leaving = mainRows(state.body)[2].nextElementSibling as HTMLElement;
    expect(leaving.textContent).toBe("detail-3");
    state.table.value.hideDetailRow(3);
    await nextTick();
    await nextTick();
    expect(leaving.isConnected).toBe(true);
    const gesture = state.choose();
    await vi.waitFor(() => expect(leaving.isConnected).toBe(false), { interval: 5 });
    if (ending === "cancel") state.controller.cancel();
    else gesture.driver.options.onEnd({ item: gesture.item });
    expect(leaving.isConnected).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
    await flushPromises();
    expect(Array.from(state.body.children)).toEqual(mainRows(state.body));
  });

  it.each(["cancel", "end"])("keeps nodes rendered by Vue during the gesture and refuses its proposal (%s)", async ending => {
    const state = await fixture({ minRows: 3 });
    const gesture = state.choose();
    state.props.value = { minRows: 5 };
    await nextTick();
    const blanks = () => Array.from(state.body.querySelectorAll(".blank-row"));
    const rendered = blanks();
    expect(rendered).toHaveLength(2);
    if (ending === "cancel") state.controller.cancel();
    else state.release(gesture, 2);
    expect(blanks()).toHaveLength(2);
    expect(blanks().every((node, index) => node === rendered[index])).toBe(true);
    expect(state.onReorder).not.toHaveBeenCalled();
    state.props.value = { minRows: 3 };
    await flushPromises();
    expect(blanks()).toHaveLength(0);
    expect(state.controller.ready.value).toBe(true);
  });

  it("does not touch stable nodes or their focus while cleaning up", async () => {
    const state = await fixture();
    const focused = state.grip(2);
    focused.focus();
    const gesture = state.choose();
    const observer = new MutationObserver(() => undefined);
    observer.observe(state.body, { childList: true });
    gesture.driver.options.onEnd({ item: gesture.item });
    expect(observer.takeRecords()).toHaveLength(0);
    expect(document.activeElement).toBe(focused);
    state.choose();
    state.controller.cancel();
    expect(observer.takeRecords()).toHaveLength(0);
    expect(document.activeElement).toBe(focused);
    observer.disconnect();
  });

  it.each([false, true])("revalidates row identity after cleanup and before invoking the owner (mutated=%s)", async mutated => {
    const state = await fixture();
    const gesture = state.choose();
    const marker = document.querySelector(".vuetable-dnd-insertion-marker")!;
    const cleanup = vi.spyOn(marker, "remove").mockImplementation(() => {
      marker.parentNode?.removeChild(marker);
      if (mutated) toRaw(state.rows.value[0]).id = 9;
    });
    state.release(gesture, 2);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(state.onReorder).toHaveBeenCalledTimes(mutated ? 0 : 1);
  });

  it("moves only displaced nodes back and keeps focus inside them", async () => {
    const state = await fixture({}, {}, records(5));
    const original = Array.from(state.body.childNodes);
    const focused = state.grip(4);
    const gesture = state.choose();
    const displaced = mainRows(state.body)[3];
    state.body.prepend(displaced);
    focused.focus();
    const observer = new MutationObserver(() => undefined);
    observer.observe(state.body, { childList: true });
    gesture.driver.options.onEnd({ item: gesture.item });
    const touched = new Set(observer.takeRecords().flatMap(record => [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)]));
    observer.disconnect();
    expect(touched.size).toBe(1);
    expect(touched.has(displaced)).toBe(true);
    expect(Array.from(state.body.childNodes).every((node, index) => node === original[index])).toBe(true);
    expect(document.activeElement).toBe(focused);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it.each(["active", "rejected"])("removes the real Sortable fallback ghost when a drag with an %s pick is torn down", async pick => {
    const state = await fixture();
    state.layout();
    const original = Array.from(state.body.childNodes);
    const driver = state.driver();
    driver.nativeDraggable = false;
    if (pick === "rejected") {
      const choose = driver.options.onChoose;
      driver.options.onChoose = (event: any) => { state.rows.value[2].name = "row-3-next"; choose(event); };
    }
    state.grip(1).dispatchEvent(mouse("mousedown", 10));
    document.dispatchEvent(mouse("mousemove", 60));
    await vi.waitFor(() => expect(state.body.querySelector(".sortable-fallback")).not.toBeNull(), { interval: 5 });
    state.disabled.value = true;
    await flushPromises();
    expect(state.body.querySelector(".sortable-fallback")).toBeNull();
    expect(state.body.childNodes).toHaveLength(original.length);
    expect(original.every((node, index) => node === state.body.childNodes[index])).toBe(true);
    expect(Sortable.active).toBeNull();
  });
});

describe("row grip focus and announcements (R5)", () => {
  const live = (state: Awaited<ReturnType<typeof fixture>>) => state.wrapper.find("[aria-live]").text();

  function outsideInput () {
    const input = document.createElement("input");
    document.body.appendChild(input);
    return input;
  }

  it("restores the focused grip by row ID after unrelated renders, reordering and loading", async () => {
    const state = await fixture();
    state.grip(2).focus();
    state.rows.value[0].name = "row-1-next";
    await flushPromises();
    expect(document.activeElement).toBe(state.grip(2));
    state.rows.value = [...state.rows.value].reverse().map(row => ({ ...row }));
    await flushPromises();
    expect(document.activeElement).toBe(state.grip(2));
    state.loading.value = true;
    await flushPromises();
    expect(document.activeElement).toBe(document.body);
    state.loading.value = false;
    await flushPromises();
    expect(document.activeElement).toBe(state.grip(2));
    state.rows.value = state.rows.value.filter(row => row.id !== 2);
    await flushPromises();
    expect(document.activeElement).toBe(document.body);
  });

  it.each(["elsewhere", "elsewhere then blurred", "pointer"])("does not steal focus after the user moved away (%s)", async destination => {
    const state = await fixture();
    const outside = outsideInput();
    state.grip(2).focus();
    state.loading.value = true;
    await flushPromises();
    if (destination === "pointer") document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    else outside.focus();
    if (destination === "elsewhere then blurred") outside.blur();
    state.loading.value = false;
    await flushPromises();
    expect(document.activeElement).toBe(destination === "elsewhere" ? outside : document.body);
    outside.remove();
  });

  it("does not take focus back from an owner that opened another control", async () => {
    const state = await fixture();
    const outside = outsideInput();
    state.onReorder.mockImplementation(event => { state.rows.value = event.rows; outside.focus(); });
    state.grip(1).focus();
    press(state.grip(1));
    await flushPromises();
    expect(state.rows.value.map(row => row.id)).toEqual([2, 1, 3]);
    expect(document.activeElement).toBe(outside);
    expect(live(state)).toBe("Row moved to position 2 of 3.");
    outside.remove();
  });

  it.each([false, true].flatMap(sorted => [false, true].map(saving => ({ sorted, saving }))))(
    "keeps focus and announces a delayed acceptance (sorted=$sorted, saving=$saving)", async ({ sorted, saving }) => {
      const state = await fixture(sorted ? { sortOrder: [{ field: "name", direction: "asc" }] } : {}, sorted ? { sortedRowDrag: "manual-on-drop" } : {});
      let proposal: any;
      state.onReorder.mockImplementation(event => { proposal = event; });
      state.grip(1).focus();
      press(state.grip(1));
      state.loading.value = saving;
      await flushPromises();
      expect(live(state)).not.toContain("Row moved");
      if (sorted) state.props.value = { sortOrder: proposal.nextSortOrder };
      state.rows.value = proposal.rows;
      state.loading.value = false;
      await flushPromises();
      expect(state.rows.value.map(row => row.id)).toEqual([2, 1, 3]);
      expect(live(state)).toBe("Row moved to position 2 of 3.");
      expect(document.activeElement).toBe(state.grip(1));
      expect(state.controller.error.value).toBeNull();
    });

  it("does not announce a proposal that the owner superseded", async () => {
    const state = await fixture();
    let proposal: any;
    state.onReorder.mockImplementation(event => { proposal = event; });
    press(state.grip(1));
    await flushPromises();
    state.rows.value = [...state.rows.value].reverse();
    await flushPromises();
    state.rows.value = proposal.rows;
    await flushPromises();
    expect(live(state)).not.toContain("Row moved");
  });

  it("releases its focus listeners on unmount", async () => {
    const state = await fixture();
    state.grip(2).focus();
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    state.loading.value = true;
    await flushPromises();
    state.wrapper.unmount();
    const registered = added.mock.calls.filter(call => ["focusin", "pointerdown"].includes(call[0]));
    expect(registered.length).toBeGreaterThan(0);
    registered.forEach(([name, listener]) => expect(removed.mock.calls.some(call => call[0] === name && call[1] === listener)).toBe(true));
  });
});

describe("callback diagnostics (R6)", () => {
  async function failed () {
    const state = await fixture();
    state.onReorder.mockImplementationOnce(() => { throw new Error("owner refused"); });
    state.release(state.choose(), 2);
    await flushPromises();
    expect(state.controller.error.value?.message).toBe("owner refused");
    return state;
  }

  it.each(["pointer", "keyboard", "move"])("clears a stale callback error after a successful %s proposal", async input => {
    const state = await failed();
    if (input === "pointer") state.release(state.choose(), 2);
    if (input === "keyboard") press(state.grip(1));
    if (input === "move") expect(state.controller.move(0, 1)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(2);
    expect(state.controller.error.value).toBeNull();
  });

  it("keeps the error through binds, cancellations, no-ops and failed moves", async () => {
    const state = await failed();
    state.rows.value = records();
    await flushPromises();
    state.choose();
    state.controller.cancel();
    state.controller.refresh();
    await flushPromises();
    expect(state.controller.move(0, 0)).toBe(false);
    expect(state.controller.move(-1, 2)).toBe(false);
    state.release(state.choose(), 0, 15);
    await flushPromises();
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(state.controller.error.value?.message).toBe("owner refused");
    state.onReorder.mockImplementationOnce(() => { throw new Error("move refused"); });
    expect(() => state.controller.move(0, 1)).toThrow("move refused");
    expect(state.controller.error.value?.message).toBe("owner refused");
  });

  it("keeps the sorted partial-accept diagnostic until a proposal succeeds", async () => {
    const state = await fixture({ sortOrder: [{ field: "name", direction: "asc" }] }, { sortedRowDrag: "manual-on-drop" });
    state.onReorder.mockImplementationOnce(event => { state.rows.value = event.rows; });
    expect(state.controller.move(0, 1)).toBe(true);
    await flushPromises();
    expect(state.controller.error.value?.message).toMatch(/atomic/);
    state.onReorder.mockImplementationOnce(() => { throw new Error("move refused"); });
    expect(() => state.controller.move(0, 1)).toThrow("move refused");
    expect(state.controller.error.value?.message).toMatch(/atomic/);
    expect(state.controller.move(0, 1)).toBe(true);
    await flushPromises();
    expect(state.controller.error.value).toBeNull();
  });
});

describe("render reconciliation (COL1 rows)", () => {
  it.each(["css", "rows", "clones", "sort", "slot"])("settles when the owner renders ready beside an inline %s value", async inline => {
    const rows = ref(records());
    const disabled = ref(false);
    const table = ref<any>(null);
    let controller!: ReturnType<typeof useRowDrag<Row>>;
    let renders = 0;
    const wrapper = mount(defineComponent({ setup () {
      controller = useRowDrag<Row>(table, { onReorder: () => undefined, disabled });
      return () => {
        if (++renders > 40) throw new Error("render loop");
        const active = controller.ready.value;
        return h("div", [h("output", String(active)), h(Vuetable, {
          ref: table, apiMode: false, fields: ["__handle", "name"],
          data: inline === "rows" ? [...rows.value] : inline === "clones" ? rows.value.map(row => ({ ...row })) : rows.value,
          ...(inline === "css" ? { css: { tableWrapper: "inline" } } : {}),
          ...(inline === "sort" ? { sortOrder: [] } : {})
        }, inline === "slot" ? { ...(active ? { name: () => "slot" } : {}), tableFooter: () => h("tr", [h("td", String(active))]) } : {})]);
      };
    } }), { attachTo: document.body, global: { config: { errorHandler: () => undefined, warnHandler: () => undefined } } });
    const settle = async () => { await vi.waitFor(() => expect(renders > 40 || controller.ready.value === !disabled.value).toBe(true)); await flushPromises(); };
    await settle();
    expect(renders).toBeLessThanOrEqual(6);
    expect(wrapper.find("output").text()).toBe("true");
    const settled = renders;
    disabled.value = true;
    expect(controller.ready.value).toBe(false);
    await settle();
    expect(wrapper.find("output").text()).toBe("false");
    disabled.value = false;
    await settle();
    expect(controller.ready.value).toBe(true);
    expect(renders - settled).toBeLessThanOrEqual(6);
  });
});
