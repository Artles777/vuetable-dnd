import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
// @ts-ignore
import Sortable from "sortablejs";
import { afterEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { useColumnDrag, useRowDrag } from "../src/dnd";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());

const seeds = [0x1a2b3c, 0x5eed, 0xc0ffee, 0x7fffffff];
const rowIds = [91, "row-z/81", "007", 7, "7", "row-alpha", -42, "tail:203"];
const columnIds = ["cedar", "amber", "violet", "birch", "teal", "indigo"];
type RowId = typeof rowIds[number];
type Row = { id: RowId; label: string };

function randomSource (seed: number) {
  let state = seed;
  return (limit: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % limit;
  };
}

function shuffled<Value> (values: readonly Value[], random: (limit: number) => number) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const target = random(index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function moved<Value> (values: readonly Value[], source: number, target: number) {
  const selected = values[source];
  const remaining = values.filter((_value, index) => index !== source);
  return [...remaining.slice(0, target), selected, ...remaining.slice(target)];
}

function records (ids: readonly RowId[], revision: number): Row[] {
  return ids.map(id => ({ id, label: `${typeof id}:${id}@${revision}` }));
}

function keyboard (element: Element, key: string) {
  element.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }));
}

async function disposeWithStaleCallbacks (state: {
  wrapper: ReturnType<typeof mount>;
  controller: ReturnType<typeof useRowDrag>;
  onReorder: ReturnType<typeof vi.fn>;
}, kind: "row" | "column") {
  const root = state.wrapper.find(kind === "row" ? "tbody" : "thead tr:last-child").element as HTMLElement;
  const item = root.querySelector(kind === "row" ? "tr[item-index]" : "th") as HTMLElement;
  const button = item.querySelector("button")!;
  const driver = Sortable.get(root);
  expect(driver).toBeTruthy();
  const choose = driver.option("onChoose");
  const start = driver.option("onStart");
  const end = driver.option("onEnd");
  const unchoose = driver.option("onUnchoose");
  const destroy = vi.spyOn(driver, "destroy");
  const add = vi.spyOn(document, "addEventListener");
  const remove = vi.spyOn(document, "removeEventListener");
  const addWindow = vi.spyOn(window, "addEventListener");
  const removeWindow = vi.spyOn(window, "removeEventListener");
  Array.from(root.children).forEach((cell, index) => {
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ left: index * 100, right: (index + 1) * 100, top: index * 40, bottom: (index + 1) * 40, width: 100, height: 40 } as DOMRect);
  });
  choose({ item, originalEvent: new MouseEvent("mousedown", { clientX: 10, clientY: 10 }) });
  start({ item });
  const calls = state.onReorder.mock.calls.length;
  state.wrapper.unmount();
  await flushPromises();
  expect(destroy).toHaveBeenCalledTimes(1);
  const listeners = add.mock.calls.filter(call => call[2] === true && !["mouseover", "mouseout"].includes(call[0]));
  expect(listeners.length).toBeGreaterThan(0);
  for (const [name, listener] of listeners) {
    expect(remove.mock.calls.some(call => call[0] === name && call[1] === listener && call[2] === true), `unreleased document listener: ${name}`).toBe(true);
  }
  expect(addWindow.mock.calls.some(call => call[0] === "blur")).toBe(true);
  for (const [name, listener] of addWindow.mock.calls) {
    expect(removeWindow.mock.calls.some(call => call[0] === name && call[1] === listener), `unreleased window listener: ${name}`).toBe(true);
  }
  choose({ item });
  start({ item });
  end({ item });
  unchoose();
  keyboard(button, kind === "row" ? "ArrowDown" : "ArrowRight");
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 190, clientY: 70 }));
  expect(state.controller.move(0, 1)).toBe(false);
  state.controller.cancel();
  state.controller.refresh();
  await flushPromises();
  expect(state.onReorder).toHaveBeenCalledTimes(calls);
  expect(state.controller.ready.value).toBe(false);
  expect(Sortable.get(root)).toBeNull();
  expect(root.querySelector(".vuetable-drag-handle, .vuetable-column-drag-handle")).toBeNull();
  expect(document.querySelector(".vuetable-dnd-insertion-marker, .vuetable-column-drag-preview, [data-vuetable-column-drag-image], [data-vuetable-column-drag-style], .vuetable-dnd-source")).toBeNull();
}

describe("seeded mounted DnD reference models", () => {
  it.each(seeds)("rows: seed %i, 130 interleaved actions", async seed => {
    const random = randomSource(seed);
    let expected = [...rowIds];
    let revision = 0;
    const selected = new Set<RowId>();
    const details = new Set<RowId>();
    const rows = ref(records(expected, revision));
    const table = ref<any>(null);
    const disabled = ref(false);
    const loading = ref(false);
    const sortOrder = ref<any[]>([]);
    let accept = false;
    let proposal: RowId[] = [];
    let source = 0;
    let target = 0;
    let attempts = 0;
    const onReorder = vi.fn(event => {
      expect(event.rows.map((row: Row) => row.id)).toEqual(proposal);
      expect(event.id).toBe(expected[source]);
      expect(event.row).toBe(rows.value[source]);
      expect(event.oldIndex).toBe(source);
      expect(event.newIndex).toBe(target);
      expect(event.rows).not.toBe(rows.value);
      for (const row of event.rows) expect(row).toBe(rows.value.find(candidate => candidate.id === row.id));
      if (accept) rows.value = event.rows;
    });
    let controller!: ReturnType<typeof useRowDrag>;
    const detailRowComponent = defineComponent({ render: () => h("span", "detail") });
    const wrapper = mount(defineComponent({ setup () {
      controller = useRowDrag(table, { onReorder, disabled, loading });
      return () => h(Vuetable, { ref: table, apiMode: false, data: rows.value, fields: ["__handle", "__checkbox", "label"], sortOrder: sortOrder.value,
        detailRowComponent });
    } }), { attachTo: document.body });
    const control = ref<any>(null);
    mount(defineComponent({ setup: () => () => h(Vuetable, { ref: control, apiMode: false, data: rows.value, fields: ["__checkbox", "label"], detailRowComponent }) }));
    let coreRetainsRemovedDetails: boolean | undefined;
    await flushPromises();

    async function attempt (from: number, to: number, accepted: boolean, viaKeyboard = false, allowed = true) {
      attempts++;
      source = from;
      target = to;
      accept = accepted;
      proposal = allowed ? moved(expected, from, to) : [...expected];
      const before = rows.value;
      const beforeRecords = [...before];
      const calls = onReorder.mock.calls.length;
      if (viaKeyboard) keyboard(wrapper.findAll(".vuetable-drag-handle")[from].element, to > from ? "ArrowDown" : "ArrowUp");
      else expect(controller.move(from, to)).toBe(allowed);
      expect(onReorder).toHaveBeenCalledTimes(calls + Number(allowed));
      expect(before).toEqual(beforeRecords);
      if (allowed && accepted) expected = [...proposal];
      else expect(rows.value).toBe(before);
      await flushPromises();
    }

    const actions = ["accept", "reject", "key-accept", "key-reject", "same-ids", "replace", "rapid", "selection", "detail", "disabled", "loading", "sorted", "noop"];
    for (let round = 0; round < 10; round++) {
      for (const action of shuffled(actions, random)) {
        const label = `row seed=${seed} round=${round} action=${action}`;
        const from = random(expected.length);
        const to = (from + 1 + random(expected.length - 1)) % expected.length;
        if (["accept", "reject", "key-accept", "key-reject"].includes(action)) {
          const adjacent = from === expected.length - 1 ? from - 1 : from + 1;
          await attempt(from, action.startsWith("key") ? adjacent : to, action.endsWith("accept"), action.startsWith("key"));
        } else if (["same-ids", "replace", "rapid"].includes(action)) {
          if (action !== "same-ids") expected = shuffled(rowIds, random).slice(0, 4 + random(5));
          if (action === "rapid") {
            rows.value = records(shuffled(rowIds, random).slice(0, 3), ++revision);
            rows.value = records([], ++revision);
          }
          rows.value = records(expected, ++revision);
          await flushPromises();
          const removedDetails = [...details].filter(id => !expected.includes(id));
          if (removedDetails.length) coreRetainsRemovedDetails ??= control.value.isVisibleDetailRow(removedDetails[0]);
          if (coreRetainsRemovedDetails === false) removedDetails.forEach(id => details.delete(id));
        } else if (action === "selection" || action === "detail") {
          const id = expected[from];
          const model = action === "selection" ? selected : details;
          for (const target of [table.value, control.value]) {
            if (action === "selection") target[model.has(id) ? "unselectId" : "selectId"](id);
            else target.toggleDetailRow(id);
          }
          if (model.has(id)) model.delete(id);
          else model.add(id);
        } else if (action === "disabled" || action === "loading" || action === "sorted") {
          const staleButton = wrapper.findAll(".vuetable-drag-handle")[from].element;
          if (action === "disabled") disabled.value = true;
          if (action === "loading") loading.value = true;
          if (action === "sorted") sortOrder.value = [{ field: "label", direction: "asc" }];
          await flushPromises();
          await attempt(from, to, true, false, false);
          const calls = onReorder.mock.calls.length;
          keyboard(staleButton, from === expected.length - 1 ? "ArrowUp" : "ArrowDown");
          expect(onReorder).toHaveBeenCalledTimes(calls);
          disabled.value = loading.value = false;
          sortOrder.value = [];
          await flushPromises();
          await attempt(from, to, true);
        } else {
          await attempt(from, from, true, false, false);
          await attempt(-1, to, true, false, false);
          await attempt(from, expected.length, true, false, false);
          await attempt(0.5, to, true, false, false);
          await attempt(0, -1, true, true, false);
          await attempt(expected.length - 1, expected.length, true, true, false);
        }
        await flushPromises();
        expect(rows.value.map(row => row.id), label).toEqual(expected);
        expect(wrapper.findAll("tbody > tr[item-index]").map(row => row.find("td:last-child").text()), label).toEqual(records(expected, revision).map(row => row.label));
        expect(wrapper.findAll("tbody > tr[item-index]").map(row => row.attributes("item-index")), label).toEqual(expected.map((_id, index) => String(index)));
        for (const id of rowIds) {
          expect(table.value.isSelectedRow(id), label).toBe(selected.has(id));
          expect(table.value.isVisibleDetailRow(id), label).toBe(details.has(id));
          expect(control.value.isSelectedRow(id), `core-only ${label}`).toBe(selected.has(id));
          expect(control.value.isVisibleDetailRow(id), `core-only ${label}`).toBe(details.has(id));
        }
        expect(controller.ready.value, label).toBe(true);
        expect(controller.error.value, label).toBeNull();
      }
    }
    await disposeWithStaleCallbacks({ wrapper, controller, onReorder }, "row");
    expect(attempts).toBe(160);
    expect(onReorder).toHaveBeenCalledTimes(70);
    console.debug(JSON.stringify({ kind: "row", seed, actions: 130, attempts, proposals: onReorder.mock.calls.length, assertions: expect.getState().assertionCalls }));
  }, 30000);

  it.each(seeds)("columns: seed %i, 120 interleaved actions", async seed => {
    const random = randomSource(seed);
    let expected = [...columnIds];
    const hidden = new Set<string>();
    const fields = ref(columnIds.map(name => ({ name, title: name, visible: true })));
    const order = ref([...expected]);
    const disabled = ref(false);
    const loading = ref(false);
    const table = ref<any>(null);
    let accept = false;
    let proposal: string[] = [];
    let source = 0;
    let target = 0;
    let attempts = 0;
    const onReorder = vi.fn(event => {
      expect(event.order).toEqual(proposal);
      expect(event.fields.map((field: { name: string }) => field.name)).toEqual(proposal);
      expect(event.oldIndex).toBe(source);
      expect(event.newIndex).toBe(target);
      expect(event.order).not.toBe(order.value);
      for (const field of event.fields) expect(field).toBe(fields.value.find(candidate => candidate.name === field.name));
      if (accept) order.value = event.order;
    });
    let controller!: ReturnType<typeof useColumnDrag>;
    const wrapper = mount(defineComponent({ setup () {
      controller = useColumnDrag(table, { onReorder, disabled, loading });
      return () => h(Vuetable, { ref: table, apiMode: false, fields: fields.value, columnOrder: order.value, data: [Object.fromEntries(columnIds.map(name => [name, name]))] });
    } }), { attachTo: document.body });
    await flushPromises();

    async function attempt (from: number, to: number, accepted: boolean, viaKeyboard = false, allowed = true) {
      attempts++;
      source = from;
      target = to;
      accept = accepted;
      const visible = expected.filter(name => !hidden.has(name));
      const reordered = allowed ? moved(visible, visible.indexOf(expected[from]), visible.indexOf(expected[to])) : visible;
      const replacements = reordered[Symbol.iterator]();
      proposal = expected.map(name => hidden.has(name) ? name : replacements.next().value!);
      const before = order.value;
      const calls = onReorder.mock.calls.length;
      if (viaKeyboard) keyboard(wrapper.findAll(".vuetable-column-drag-handle")[visible.indexOf(expected[from])].element, to > from ? "ArrowRight" : "ArrowLeft");
      else expect(controller.move(from, to)).toBe(allowed);
      expect(onReorder).toHaveBeenCalledTimes(calls + Number(allowed));
      expect(before).toEqual(expected);
      if (allowed && accepted) expected = [...proposal];
      else expect(order.value).toBe(before);
      await flushPromises();
    }

    const actions = ["accept", "reject", "key-accept", "key-reject", "same-fields", "external", "hide", "rapid", "disabled", "loading", "noop", "refresh"];
    for (let round = 0; round < 10; round++) {
      for (const action of shuffled(actions, random)) {
        const label = `column seed=${seed} round=${round} action=${action}`;
        const visible = expected.filter(name => !hidden.has(name));
        const fromVisible = random(visible.length);
        const toVisible = (fromVisible + 1 + random(visible.length - 1)) % visible.length;
        const from = expected.indexOf(visible[fromVisible]);
        const to = expected.indexOf(visible[toVisible]);
        if (["accept", "reject", "key-accept", "key-reject"].includes(action)) {
          const adjacent = fromVisible === visible.length - 1 ? fromVisible - 1 : fromVisible + 1;
          await attempt(from, action.startsWith("key") ? expected.indexOf(visible[adjacent]) : to, action.endsWith("accept"), action.startsWith("key"));
        } else if (action === "same-fields") {
          fields.value = shuffled(fields.value, random).map(field => ({ ...field }));
        } else if (action === "external" || action === "rapid") {
          if (action === "rapid") {
            order.value = shuffled(columnIds, random);
            order.value = [...columnIds].reverse();
            fields.value = fields.value.map(field => ({ ...field }));
          }
          expected = shuffled(columnIds, random);
          order.value = [...expected];
        } else if (action === "hide") {
          const name = expected[random(expected.length)];
          if (hidden.has(name)) hidden.delete(name);
          else if (visible.length > 2) hidden.add(name);
          fields.value = fields.value.map(field => ({ ...field, visible: !hidden.has(field.name) }));
        } else if (action === "disabled" || action === "loading") {
          const staleButton = wrapper.findAll(".vuetable-column-drag-handle")[fromVisible].element;
          const flag = action === "disabled" ? disabled : loading;
          flag.value = true;
          await flushPromises();
          await attempt(from, to, true, false, false);
          const calls = onReorder.mock.calls.length;
          keyboard(staleButton, fromVisible === visible.length - 1 ? "ArrowLeft" : "ArrowRight");
          expect(onReorder).toHaveBeenCalledTimes(calls);
          flag.value = false;
          await flushPromises();
          await attempt(from, to, true);
        } else if (action === "noop") {
          await attempt(from, from, true, false, false);
          await attempt(-1, to, true, false, false);
          await attempt(from, expected.length, true, false, false);
          await attempt(0.5, to, true, false, false);
          await attempt(expected.indexOf(visible[0]), -1, true, true, false);
          await attempt(expected.indexOf(visible[visible.length - 1]), expected.length, true, true, false);
          if (hidden.size) await attempt(expected.indexOf([...hidden][0]), to, true, false, false);
        } else {
          controller.cancel();
          controller.refresh();
        }
        await flushPromises();
        expect(order.value, label).toEqual(expected);
        expect(wrapper.findAll("thead tr:last-child > th:not(.vuetable-th-gutter)").map(cell => cell.text()), label).toEqual(expected.filter(name => !hidden.has(name)));
        expect(wrapper.findAll("tbody > tr[item-index] > td").map(cell => cell.text()), label).toEqual(expected.filter(name => !hidden.has(name)));
        expect(controller.ready.value, label).toBe(true);
        expect(controller.error.value, label).toBeNull();
      }
    }
    await disposeWithStaleCallbacks({ wrapper, controller, onReorder }, "column");
    expect(attempts).toBeGreaterThanOrEqual(140);
    expect(onReorder).toHaveBeenCalledTimes(60);
    console.debug(JSON.stringify({ kind: "column", seed, actions: 120, attempts, proposals: onReorder.mock.calls.length, assertions: expect.getState().assertionCalls }));
  }, 30000);
});
