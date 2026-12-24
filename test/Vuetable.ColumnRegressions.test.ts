import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, ref, watch } from "vue";
import type * as VueDemiRuntime from "vue-demi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { VuetableColumn } from "vuetable-next/vue3";
import VuetableDraggable from "../src/dnd/VuetableDraggable.vue";
import { useColumnDrag } from "../src/dnd/useColumnDrag";
import type { ColumnDragField } from "../src/dnd/useColumnDrag";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  root: HTMLElement;

  options: any;

  destroy = vi.fn();

  constructor (root: HTMLElement, options: any) {
    this.root = root;
    this.options = options;
    drivers.instances.push(this);
  }
} }));

enableAutoUnmount(afterEach);
beforeEach(() => { drivers.instances.length = 0; });
afterEach(() => { vi.restoreAllMocks(); });

const integrations = ["composable", "wrapper"] as const;
type Integration = typeof integrations[number];
const grip = ".vuetable-column-drag-handle";
const columnDrivers = () => drivers.instances.filter(driver => driver.options.handle === grip);

async function fixture (integration: Integration, initial: ColumnDragField[] = ["first", "second", "third"], extra: Record<string, any> = {}, canDrag?: (field: any, index: number) => boolean, target: HTMLElement = document.body) {
  const fields = ref<ColumnDragField[]>(initial);
  const props = ref<Record<string, any>>({ columnOrder: [], ...extra });
  const disabled = ref(false);
  const loading = ref(false);
  const columnDrag = ref(true);
  const key = ref(0);
  const reference = ref<any>(null);
  const rows = [{ id: 1 }];
  const onReorder = vi.fn();
  let controller: ReturnType<typeof useColumnDrag>;
  let renders = 0;
  const wrapper = mount(defineComponent({ setup () {
    if (integration === "composable") controller = useColumnDrag(computed(() => columnDrag.value ? reference.value : null), { onReorder, disabled, loading, canDrag });
    return () => {
      renders++;
      return integration === "composable"
        ? h(Vuetable, { ref: reference, key: key.value, apiMode: false, data: rows, fields: fields.value, ...props.value })
        : h(VuetableDraggable, { ref: reference, key: key.value, rows, fields: fields.value, columnDrag: columnDrag.value, columnCanDrag: canDrag, disabled: disabled.value, loading: loading.value, onColumnReorder: onReorder, ...props.value });
    };
  } }), { attachTo: target });
  await flushPromises();
  const table = () => integration === "composable" ? reference.value : reference.value.table;
  const columns = () => (integration === "composable" ? controller : reference.value.columns) as ReturnType<typeof useColumnDrag>;
  const header = () => wrapper.findAll("thead tr").at(-1)!.element as HTMLElement;
  const cells = () => Array.from(header().querySelectorAll<HTMLElement>(":scope > th"));
  const grips = () => cells().map(cell => cell.querySelector<HTMLButtonElement>(grip));
  return { wrapper, fields, props, disabled, loading, columnDrag, key, onReorder, table, columns, header, cells, grips, renders: () => renders, driver: () => columnDrivers().at(-1) };
}
type State = Awaited<ReturnType<typeof fixture>>;

function measure (state: State) {
  const bounds = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 40, height: 40 }) as DOMRect;
  const cells = state.cells();
  vi.spyOn(state.header(), "getBoundingClientRect").mockReturnValue(bounds(0, cells.length * 100));
  cells.forEach((cell, index) => vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(bounds(index * 100, (index + 1) * 100)));
}

function choose (state: State, index = 0) {
  measure(state);
  const item = state.cells()[index];
  const driver = state.driver();
  driver.options.onChoose({ item, originalEvent: new MouseEvent("mousedown", { clientX: index * 100 + 50, clientY: 20 }) });
  driver.options.onStart({ item });
  return { item, driver };
}

function release (state: State, index: number) {
  const point = { bubbles: true, clientX: index * 100 + 75, clientY: 20 };
  const target = state.cells()[index];
  target.dispatchEvent(new MouseEvent("mousemove", point));
  target.dispatchEvent(new MouseEvent("mouseup", point));
}

const activeGesture = () => document.querySelector("[data-vuetable-column-drag-style], [data-vuetable-column-drag-image], .vuetable-column-drag-preview, .vuetable-dnd-insertion-marker");

describe("COL1 reconciliation without readiness churn", () => {
  const renderLimit = 25;

  it.each(integrations.flatMap(integration => ["fields", "css", "slots", "predicate"].map(inline => ({ integration, inline }))))("settles a host that renders ready beside inline $inline ($integration)", async ({ integration, inline }) => {
    const reference = ref<any>(null);
    const revision = ref(0);
    const stable = { fields: ["first", "second"], css: { columnDragIcon: "app-grip" }, rows: [{ id: 1 }], order: [] as string[], canDrag: () => true };
    const predicate = ref<() => boolean>(stable.canDrag);
    const history: boolean[] = [];
    let controller: ReturnType<typeof useColumnDrag> | undefined;
    let renders = 0;
    const columns = () => integration === "composable" ? controller : reference.value?.columns as ReturnType<typeof useColumnDrag> | undefined;
    const wrapper = mount(defineComponent({ setup () {
      if (integration === "composable") controller = useColumnDrag(reference, { onReorder: () => {}, get canDrag () { return predicate.value; } });
      watch(() => columns()?.ready.value, value => { if (value !== undefined) history.push(value); }, { flush: "sync" });
      return () => {
        renders++;
        const active = renders <= renderLimit;
        const status = active ? String(columns()?.ready.value) : "render loop stopped";
        if (inline === "predicate" && integration === "composable" && active) predicate.value = () => true;
        const shared = {
          ref: reference, columnOrder: stable.order,
          fields: inline === "slots" ? undefined : inline === "fields" ? [{ name: "first", formatter: (value: unknown) => String(value) }, "second"] : stable.fields,
          css: inline === "css" ? { columnDragIcon: "app-grip", renderIcon: (classes: string[]) => `<i class="${classes.join(" ")}"></i>` } : stable.css
        };
        const slots = inline === "slots" ? { default: () => [
          h(VuetableColumn, { key: "first", field: "first" }, { header: () => h("b", "First") }),
          status === "true" ? h(VuetableColumn, { key: "second", field: "second" }) : h(VuetableColumn, { key: "second", field: "second" }, { default: () => "pending" })
        ] } : undefined;
        return h("div", [
          h("output", status), h("span", revision.value),
          integration === "composable"
            ? h(Vuetable, { ...shared, apiMode: false, data: stable.rows }, slots)
            : h(VuetableDraggable, { ...shared, rows: stable.rows, columnDrag: true, columnCanDrag: inline === "predicate" ? () => true : stable.canDrag }, slots)
        ]);
      };
    } }), { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find("output").text()).toBe("true");
    expect(renders).toBeLessThan(8);
    expect(history.filter(value => !value).length).toBeLessThanOrEqual(1);
    expect(history.at(-1)).toBe(true);
    const settled = { transitions: history.length, drivers: columnDrivers().length };
    for (let update = 0; update < 3; update++) {
      const before = renders;
      revision.value++;
      await flushPromises();
      expect(renders - before).toBeLessThanOrEqual(2);
    }
    expect(history).toHaveLength(settled.transitions);
    expect(columnDrivers()).toHaveLength(settled.drivers);
    expect(wrapper.findAll(grip)).toHaveLength(2);
    expect(columns()!.move(0, 1)).toBe(true);
  });

  it.each(["disabled", "loading"] as const)("still tears the driver down synchronously on %s", async flag => {
    const state = await fixture("composable");
    const driver = state.driver();
    state[flag].value = true;
    expect(state.columns().ready.value).toBe(false);
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    driver.options.onChoose({ item: state.cells()[0] });
    expect(activeGesture()).toBeNull();
    state[flag].value = false;
    await flushPromises();
    expect(state.columns().ready.value).toBe(true);
    expect(state.driver()).not.toBe(driver);
  });

  it.each(["header", "eligibility"])("tears the driver down before rebinding on %s loss", async change => {
    const state = await fixture("composable");
    const driver = state.driver();
    if (change === "header") state.props.value.tableHeight = "200px";
    else state.fields.value = state.fields.value.map(name => ({ name, fixed: "left" }));
    await flushPromises();
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    expect(state.columns().ready.value).toBe(change === "header");
    expect(state.wrapper.findAll(grip)).toHaveLength(change === "header" ? 3 : 0);
  });

  it("rejects pickups between a source change and its reconciliation while retaining the driver", async () => {
    const state = await fixture("composable", [{ name: "first", title: "First" }, { name: "second" }]);
    const driver = state.driver();
    const item = state.cells()[0];
    const press = () => {
      const event = new MouseEvent("mousedown", { bubbles: true, clientX: 10, clientY: 10 });
      Object.defineProperty(event, "target", { value: item.querySelector(grip) });
      return driver.options.filter(event, item);
    };
    (state.fields.value[0] as any).title = "Changed";
    expect(press()).toBe(true);
    driver.options.onChoose({ item });
    expect(activeGesture()).toBeNull();
    expect(state.columns().ready.value).toBe(true);
    await flushPromises();
    expect(state.driver()).toBe(driver);
    expect(driver.destroy).not.toHaveBeenCalled();
    expect(press()).toBe(false);
  });

  it("tears down a delayed pickup when its source changes before the engine chooses it", async () => {
    const state = await fixture("composable", [{ name: "first" }, { name: "second" }]);
    const driver = state.driver();
    const item = state.cells()[0];
    const event = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(event, "target", { value: item.querySelector(grip) });
    expect(driver.options.filter(event, item)).toBe(false);
    (state.fields.value[0] as any).width = "10px";
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    driver.options.onChoose({ item });
    expect(activeGesture()).toBeNull();
    await flushPromises();
    expect(state.columns().ready.value).toBe(true);
    expect(state.driver()).not.toBe(driver);
  });

  it("keeps public refresh as an explicit driver replacement", async () => {
    const state = await fixture("composable");
    const driver = state.driver();
    state.columns().refresh();
    expect(state.columns().ready.value).toBe(false);
    expect(driver.destroy).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(state.columns().ready.value).toBe(true);
    expect(state.driver()).not.toBe(driver);
  });
});

describe("COL3 predicates during field reconciliation", () => {
  it.each(integrations.flatMap(integration => ["removal", "rename", "in-place rename", "replacement"].map(change => ({ integration, change }))))("never evaluates a missing definition on $change ($integration)", async ({ integration, change }) => {
    const calls: [any, number][] = [];
    const canDrag = (field: any, index: number) => { calls.push([field, index]); return true; };
    const state = await fixture(integration, [{ name: "first" }, { name: "second" }, { name: "third" }], { columnOrder: ["third", "first", "second"] }, canDrag);
    calls.length = 0;
    if (change === "removal") state.fields.value.splice(1, 1);
    if (change === "rename") state.fields.value[1] = { name: "renamed" };
    if (change === "in-place rename") (state.fields.value[1] as any).name = "renamed";
    if (change === "replacement") state.fields.value = [{ name: "third" }, { name: "other" }];
    await flushPromises();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter(([field]) => field === undefined)).toEqual([]);
    const effective = state.table().tableFields.map((field: any) => field.name);
    calls.length = 0;
    expect(state.columns().move(0, 1)).toBe(change !== "in-place rename");
    calls.forEach(([field, index]) => {
      expect(state.fields.value).toContain(field);
      expect(field.name).toBe(effective[index]);
    });
  });

  it("withdraws readiness when a predicate fails during reconciliation and recovers", async () => {
    let broken = false;
    const state = await fixture("composable", undefined, {}, () => { if (broken) throw new Error("predicate failed"); return true; });
    const driver = state.driver();
    const handled = vi.fn();
    const rejected = vi.fn();
    (state.wrapper.vm as any).$.appContext.config.errorHandler = handled;
    const listeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", rejected);
    try {
      broken = true;
      state.fields.value = ["first", "second"];
      await flushPromises();
      await new Promise(resolve => setTimeout(resolve));
      expect(handled).toHaveBeenCalled();
      expect(rejected).toHaveBeenCalled();
      expect(state.columns().ready.value).toBe(false);
      expect(driver.destroy).toHaveBeenCalledTimes(1);
      broken = false;
      state.columns().refresh();
      await flushPromises();
      expect(state.columns().ready.value).toBe(true);
    } finally {
      process.removeAllListeners("unhandledRejection");
      listeners.forEach(listener => process.on("unhandledRejection", listener));
    }
  });
});

describe("COL4 grips after header-only renders", () => {
  function localized () {
    const locale = ref("en");
    const first = vi.fn(() => locale.value === "en" ? "First" : "Erste");
    const second = vi.fn(() => locale.value === "en" ? "Second" : "Zweite");
    return { locale, first, second, fields: [{ name: "first", title: first }, { name: "second", title: second }] };
  }

  it.each(integrations.flatMap(integration => ["left", "right"].map(position => ({ integration, position }))))("restores $position grips when a title dependency changes ($integration)", async ({ integration, position }) => {
    const source = localized();
    const state = await fixture(integration, source.fields, { css: { columnDragPosition: position } });
    const hostRenders = state.renders();
    for (const [language, labels] of [["de", ["Erste", "Zweite"]], ["en", ["First", "Second"]]] as const) {
      source.locale.value = language;
      await flushPromises();
      expect(state.renders()).toBe(hostRenders);
      state.cells().forEach((cell, index) => {
        expect(cell.textContent).toContain(labels[index]);
        expect(cell.querySelectorAll(grip)).toHaveLength(1);
        expect(position === "right" ? cell.lastChild : cell.firstChild).toBe(cell.querySelector(grip));
      });
    }
    expect(state.columns().ready.value).toBe(true);
    expect(columnDrivers()).toHaveLength(1);
    state.grips()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("does not evaluate title callbacks beyond the core header render", async () => {
    const plain = localized();
    mount(Vuetable, { props: { apiMode: false, data: [], fields: plain.fields } as any });
    await flushPromises();
    const dragged = localized();
    await fixture("composable", dragged.fields);
    for (const source of [plain, dragged]) {
      source.first.mockClear();
      source.locale.value = "de";
      await flushPromises();
    }
    expect(plain.first).toHaveBeenCalled();
    expect(dragged.first).toHaveBeenCalledTimes(plain.first.mock.calls.length);
  });

  it("cancels a gesture whose source grip was replaced and accepts the next one", async () => {
    const source = localized();
    const state = await fixture("composable", source.fields);
    const { item, driver } = choose(state);
    source.locale.value = "de";
    await flushPromises();
    expect(activeGesture()).toBeNull();
    release(state, 1);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.grips().every(Boolean)).toBe(true);
    const next = choose(state);
    release(state, 1);
    next.driver.options.onEnd({ item: next.item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("keeps a gesture whose source grip survives another heading's update", async () => {
    const source = localized();
    const state = await fixture("composable", [{ name: "stable", title: "Stable" }, source.fields[0]]);
    const { item, driver } = choose(state);
    source.locale.value = "de";
    await flushPromises();
    expect(activeGesture()).not.toBeNull();
    release(state, 1);
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(state.grips().every(Boolean)).toBe(true);
  });

  it("observes the innermost Vue 2 header owner, keeps grip focus and detaches the same listeners", async () => {
    vi.resetModules();
    vi.doMock("vue-demi", async importOriginal => ({ ...await importOriginal<typeof VueDemiRuntime>(), isVue2: true }));
    try {
      const { useColumnDrag: create } = await import("../src/dnd/useColumnDrag");
      const root = document.createElement("div");
      root.innerHTML = '<div class="vuetable-body-wrapper"><table><thead><tr><th id="_first">First</th><th id="_second">Second</th></tr></thead></table></div>';
      document.body.appendChild(root);
      const header = root.querySelector("tr")!;
      const listeners = new Map<string, () => void>();
      const inner = { $el: header, $children: [], $on: vi.fn((event: string, listener: () => void) => { listeners.set(event, listener); }), $off: vi.fn((event: string, listener: () => void) => { if (listeners.get(event) === listener) listeners.delete(event); }) };
      const outer = { $el: header, $children: [inner], $on: vi.fn(), $off: vi.fn() };
      const table = { $el: root, columnOrder: [], tableFields: [{ name: "first", visible: true }, { name: "second", visible: true }], $children: [{ $el: root, $children: [outer] }] };
      const host = mount(defineComponent({ setup () { create(ref(table) as any, { onReorder: () => {} }); return () => null; } }));
      await flushPromises();
      expect(root.querySelectorAll(grip)).toHaveLength(2);
      expect(inner.$on.mock.calls.map(([event]) => event)).toEqual(["hook:beforeUpdate", "hook:updated"]);
      expect(outer.$on).not.toHaveBeenCalled();
      header.querySelector<HTMLButtonElement>(grip)!.focus();
      listeners.get("hook:beforeUpdate")!();
      header.children[0].innerHTML = "Erste";
      listeners.get("hook:updated")!();
      expect(document.activeElement).toBe(document.body);
      await flushPromises();
      expect(root.querySelectorAll(grip)).toHaveLength(2);
      expect(document.activeElement).toBe(header.children[0].querySelector(grip));
      host.unmount();
      expect(listeners.size).toBe(0);
      expect(root.querySelectorAll(grip)).toHaveLength(0);
      root.remove();
    } finally {
      vi.doUnmock("vue-demi");
      vi.resetModules();
    }
  });

  it.each(integrations)("follows a replaced table and stops after dragging is turned off (%s)", async integration => {
    const source = localized();
    const state = await fixture(integration, source.fields);
    state.key.value++;
    await flushPromises();
    source.locale.value = "de";
    await flushPromises();
    expect(state.grips().every(Boolean)).toBe(true);
    state.columnDrag.value = false;
    await flushPromises();
    expect(state.wrapper.findAll(grip)).toHaveLength(0);
    source.locale.value = "en";
    await flushPromises();
    expect(state.wrapper.findAll(grip)).toHaveLength(0);
  });
});

describe("COL6 callback error recovery", () => {
  it.each(["pointer", "programmatic"])("clears the previous failure only after a successful %s operation", async operation => {
    const state = await fixture("composable");
    const failure = new Error("owner refused");
    state.onReorder.mockImplementationOnce(() => { throw failure; });
    const failed = choose(state);
    release(state, 1);
    failed.driver.options.onEnd({ item: failed.item });
    expect(state.columns().error.value).toBe(failure);
    await flushPromises();
    expect(state.columns().error.value).toBe(failure);
    choose(state);
    expect(state.columns().error.value).toBe(failure);
    state.columns().cancel();
    await flushPromises();
    expect(state.columns().error.value).toBe(failure);
    const idle = choose(state);
    idle.driver.options.onEnd({ item: idle.item });
    expect(state.columns().move(0, 0)).toBe(false);
    await flushPromises();
    expect(state.columns().error.value).toBe(failure);
    if (operation === "pointer") {
      const next = choose(state);
      release(state, 1);
      next.driver.options.onEnd({ item: next.item });
    } else expect(state.columns().move(0, 1)).toBe(true);
    expect(state.onReorder).toHaveBeenCalledTimes(2);
    expect(state.columns().error.value).toBeNull();
  });

  it("keeps the failure when the core setter rejects a later operation", async () => {
    const state = await fixture("composable", undefined, { columnOrder: undefined });
    state.onReorder.mockImplementationOnce(() => { throw new Error("owner refused"); });
    const failed = choose(state);
    release(state, 1);
    failed.driver.options.onEnd({ item: failed.item });
    const diagnostic = state.columns().error.value;
    expect(diagnostic?.message).toBe("owner refused");
    await flushPromises();
    state.table().$.setupState.setColumnOrder = () => false;
    expect(state.columns().move(0, 1)).toBe(false);
    expect(state.columns().error.value).toBe(diagnostic);
  });
});

describe("COL ownership-safe header restoration", () => {
  it("keeps the focused grip when a cancelled gesture puts its header back", async () => {
    const state = await fixture("composable");
    state.grips()[0]!.focus();
    const { item } = choose(state);
    state.header().appendChild(item);
    state.columns().cancel();
    await flushPromises();
    expect(state.cells()[0]).toBe(item);
    expect(document.activeElement).toBe(state.grips()[0]);
  });

  it("does not touch the header when the engine left its order intact", async () => {
    const state = await fixture("composable");
    const { item, driver } = choose(state);
    const insert = vi.spyOn(state.header(), "insertBefore");
    const append = vi.spyOn(state.header(), "appendChild");
    release(state, 2);
    driver.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it.each([0, 1, 2])("puts a displaced source %i back without disturbing its siblings", async index => {
    const state = await fixture("composable");
    const original = Array.from(state.header().childNodes);
    const { item } = choose(state, index);
    state.header().insertBefore(item, index === 2 ? state.header().firstChild : null);
    expect(Array.from(state.header().childNodes)).not.toEqual(original);
    state.columns().cancel();
    expect(Array.from(state.header().childNodes)).toEqual(original);
  });

  it.each(["cancel", "drop"])("keeps removed headers removed and new headers present on %s", async finish => {
    const state = await fixture("composable");
    const [first, second, third] = state.cells();
    const { item, driver } = choose(state);
    third.remove();
    const added = document.createElement("th");
    state.header().insertBefore(added, second.nextSibling);
    state.header().appendChild(item);
    const engineClone = item.cloneNode(true) as HTMLElement;
    engineClone.classList.add("vuetable-column-drag-fallback");
    state.header().appendChild(engineClone);
    if (finish === "cancel") state.columns().cancel();
    else {
      release(state, 1);
      driver.options.onEnd({ item });
    }
    expect(state.cells()).toEqual([first, second, added]);
    expect(third.isConnected).toBe(false);
    expect(engineClone.isConnected).toBe(false);
    expect(state.onReorder).not.toHaveBeenCalled();
  });

  it("rejects a drop after a non-column header node was replaced", async () => {
    const state = await fixture("composable");
    const { item, driver } = choose(state);
    state.header().appendChild(document.createComment("replacement"));
    release(state, 1);
    driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
  });
});

describe("column grip focus", () => {
  const identities = (state: State) => state.grips().map(button => button?.getAttribute("data-column-identity"));
  const gripOf = (state: State, identity: string) => state.grips()[identities(state).indexOf(identity)]!;

  function press (button: HTMLButtonElement, key = "ArrowLeft") {
    button.focus();
    button.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true }));
  }

  function outsideInput () {
    const input = document.createElement("input");
    document.body.appendChild(input);
    return input;
  }

  function dropDisabledFocus (button: HTMLButtonElement) {
    expect(button.disabled).toBe(true);
    button.disabled = false;
    button.blur();
    button.disabled = true;
    expect(document.activeElement).toBe(document.body);
  }

  function trackReveals (scroll?: (button: HTMLElement) => void) {
    const reveals: (string | null)[] = [];
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value (this: HTMLElement, settings: unknown) {
      expect(settings).toEqual({ block: "nearest", inline: "nearest" });
      reveals.push(this.getAttribute("data-column-identity"));
      scroll?.(this);
    } });
    return reveals;
  }

  function expectPassive (focus: { mock: { calls: unknown[][] } }) {
    expect(focus.mock.calls.length).toBeGreaterThan(0);
    focus.mock.calls.forEach(([settings]) => expect(settings).toEqual({ preventScroll: true }));
  }

  afterEach(() => {
    document.body.querySelectorAll(":scope > input").forEach(input => input.remove());
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it.each(integrations.flatMap(integration => [false, true].map(saving => ({ integration, saving }))))("C1 follows the moved column through a delayed acceptance ($integration, saving=$saving)", async ({ integration, saving }) => {
    const state = await fixture(integration);
    const reveals = trackReveals();
    let proposal: any;
    state.onReorder.mockImplementation(event => { proposal = event; });
    press(gripOf(state, "second"));
    state.loading.value = saving;
    await flushPromises();
    expect(proposal.order).toEqual(["second", "first", "third"]);
    expect(identities(state)).toEqual(["first", "second", "third"]);
    if (saving) dropDisabledFocus(gripOf(state, "second"));
    else expect(document.activeElement).toBe(gripOf(state, "second"));
    expect(reveals).toEqual([]);
    state.props.value = { columnOrder: proposal.order };
    await flushPromises();
    expect(reveals).toEqual(saving ? [] : ["second"]);
    state.loading.value = false;
    await flushPromises();
    expect(identities(state)).toEqual(["second", "first", "third"]);
    expect(document.activeElement).toBe(state.grips()[0]);
    expect(reveals).toEqual(["second"]);
  });

  it.each(integrations.flatMap(integration => ["ArrowLeft", "ArrowRight"].flatMap(key => [true, false].map(controlled => ({ integration, key, controlled })))))("C1 reveals the grip once after an immediate move ($integration, $key, controlled=$controlled)", async ({ integration, key, controlled }) => {
    const state = await fixture(integration, undefined, controlled ? {} : { columnOrder: undefined });
    const reveals = trackReveals();
    if (controlled) state.onReorder.mockImplementation(event => { state.props.value = { columnOrder: event.order }; });
    press(gripOf(state, "second"), key);
    await flushPromises();
    expect(identities(state)).toEqual(key === "ArrowLeft" ? ["second", "first", "third"] : ["first", "third", "second"]);
    expect(document.activeElement).toBe(gripOf(state, "second"));
    expect(reveals).toEqual(["second"]);
    state.loading.value = true;
    await flushPromises();
    state.loading.value = false;
    await flushPromises();
    expect(reveals).toEqual(["second"]);
  });

  it.each(integrations)("C1 keeps the pending reveal across passive title updates (%s)", async integration => {
    const locale = ref("en");
    const state = await fixture(integration, ["first", "second", "third"].map(name => ({ name, title: () => `${name} ${locale.value}` })));
    const reveals = trackReveals();
    let proposal: any;
    state.onReorder.mockImplementation(event => { proposal = event; });
    press(gripOf(state, "second"), "ArrowRight");
    await flushPromises();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const previous = gripOf(state, "second");
    locale.value = "de";
    await flushPromises();
    expect(gripOf(state, "second")).not.toBe(previous);
    expect(document.activeElement).toBe(gripOf(state, "second"));
    expectPassive(focus);
    expect(reveals).toEqual([]);
    state.props.value = { columnOrder: proposal.order };
    await flushPromises();
    expect(document.activeElement).toBe(state.grips()[2]);
    expect(reveals).toEqual(["second"]);
    locale.value = "fr";
    await flushPromises();
    expect(document.activeElement).toBe(state.grips()[2]);
    expect(reveals).toEqual(["second"]);
  });

  it("C1 drops the pending reveal when the owner settles on another order", async () => {
    const state = await fixture("composable");
    const reveals = trackReveals();
    press(gripOf(state, "second"));
    await flushPromises();
    for (const order of [["third", "first", "second"], ["second", "first", "third"]]) {
      state.props.value = { columnOrder: order };
      await flushPromises();
      expect(identities(state)).toEqual(order);
      expect(document.activeElement).toBe(gripOf(state, "second"));
    }
    expect(reveals).toEqual([]);
  });

  it("C1 keeps the fixed header and body aligned when it reveals the grip", async () => {
    const state = await fixture("composable", undefined, { tableHeight: "100px" });
    const headWrapper = state.header().closest<HTMLElement>(".vuetable-head-wrapper")!;
    const bodyWrapper = headWrapper.parentElement!.querySelector<HTMLElement>(":scope > .vuetable-body-wrapper")!;
    const reveals = trackReveals(() => { headWrapper.scrollLeft = 48; });
    state.onReorder.mockImplementation(event => { state.props.value = { ...state.props.value, columnOrder: event.order }; });
    press(gripOf(state, "second"), "ArrowRight");
    await flushPromises();
    expect(reveals).toEqual(["second"]);
    expect(bodyWrapper.scrollLeft).toBe(48);
  });

  it.each(integrations)("C1 keeps following the column across later owner reorders (%s)", async integration => {
    const state = await fixture(integration);
    const reveals = trackReveals();
    gripOf(state, "third").focus();
    for (const order of [["third", "first", "second"], ["first", "third", "second"], ["third", "second", "first"]]) {
      state.props.value = { columnOrder: order };
      await flushPromises();
      expect(identities(state)).toEqual(order);
      expect(document.activeElement).toBe(gripOf(state, "third"));
    }
    expect(reveals).toEqual([]);
  });

  it.each(integrations.flatMap(integration => ["accepted", "rejected", "accepted later", "after the render"].map(owner => ({ integration, owner }))))("C2 leaves focus where the owner callback put it ($integration, $owner)", async ({ integration, owner }) => {
    const state = await fixture(integration);
    const reveals = trackReveals();
    const outside = outsideInput();
    let proposal: any;
    state.onReorder.mockImplementation(event => {
      proposal = event;
      if (owner === "accepted" || owner === "after the render") state.props.value = { columnOrder: event.order };
      if (owner === "after the render") void nextTick(() => outside.focus());
      else outside.focus();
    });
    press(gripOf(state, "second"));
    await flushPromises();
    if (owner === "accepted later") {
      state.props.value = { columnOrder: proposal.order };
      await flushPromises();
    }
    expect(identities(state)[0]).toBe(owner === "rejected" ? "first" : "second");
    expect(document.activeElement).toBe(outside);
    expect(reveals).toEqual([]);
  });

  it.each(["elsewhere", "elsewhere and back", "pointer"])("C2 forgets the pending reveal once the user moves away (%s)", async destination => {
    const state = await fixture("composable");
    const reveals = trackReveals();
    const outside = outsideInput();
    let proposal: any;
    state.onReorder.mockImplementation(event => { proposal = event; });
    press(gripOf(state, "second"));
    await flushPromises();
    if (destination === "pointer") document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    else outside.focus();
    if (destination === "elsewhere and back") gripOf(state, "second").focus();
    state.props.value = { columnOrder: proposal.order };
    await flushPromises();
    expect(identities(state)).toEqual(["second", "first", "third"]);
    expect(document.activeElement).toBe(destination === "elsewhere" ? outside : gripOf(state, "second"));
    expect(reveals).toEqual([]);
  });

  it.each(["elsewhere", "elsewhere then blurred", "pointer"])("C2 forgets the grip once the user moves away (%s)", async destination => {
    const state = await fixture("composable");
    const outside = outsideInput();
    gripOf(state, "second").focus();
    state.loading.value = true;
    await flushPromises();
    dropDisabledFocus(gripOf(state, "second"));
    if (destination === "pointer") document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    else outside.focus();
    if (destination === "elsewhere then blurred") outside.blur();
    state.loading.value = false;
    await flushPromises();
    expect(document.activeElement).toBe(destination === "elsewhere" ? outside : document.body);
  });

  it("C2 never focuses a grip that did not have focus", async () => {
    const state = await fixture("composable");
    state.props.value = { columnOrder: ["third", "second", "first"] };
    await flushPromises();
    expect(state.columns().move(0, 1)).toBe(true);
    await flushPromises();
    expect(document.activeElement).toBe(document.body);
  });

  it.each(integrations.flatMap(integration => ["left", "right"].map(position => ({ integration, position }))))("C3 returns focus to the recreated $position grip after title updates ($integration)", async ({ integration, position }) => {
    const locale = ref("en");
    const state = await fixture(integration, [{ name: "first", title: () => `First ${locale.value}` }, { name: "second", title: () => `Second ${locale.value}` }], { css: { columnDragPosition: position } });
    gripOf(state, "second").focus();
    const reveals = trackReveals();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    for (const language of ["de", "fr"]) {
      const previous = gripOf(state, "second");
      locale.value = language;
      await flushPromises();
      expect(state.cells()[1].textContent).toContain(`Second ${language}`);
      expect(gripOf(state, "second")).not.toBe(previous);
      expect(document.activeElement).toBe(gripOf(state, "second"));
    }
    expectPassive(focus);
    expect(reveals).toEqual([]);
  });

  it("drops the identity when its column goes away", async () => {
    const state = await fixture("composable");
    gripOf(state, "second").focus();
    state.fields.value = ["first", "third"];
    await flushPromises();
    expect(document.activeElement).toBe(document.body);
    state.fields.value = ["first", "second", "third"];
    await flushPromises();
    expect(document.activeElement).toBe(document.body);
  });

  it("follows the moved column inside a shadow root", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    const target = document.createElement("div");
    shadow.appendChild(target);
    const state = await fixture("composable", undefined, {}, undefined, target);
    state.onReorder.mockImplementation(event => { state.props.value = { columnOrder: event.order }; });
    press(gripOf(state, "second"));
    await flushPromises();
    expect(identities(state)).toEqual(["second", "first", "third"]);
    expect(shadow.activeElement).toBe(state.grips()[0]);
    host.remove();
  });

  it("releases its focus listeners on unmount", async () => {
    const state = await fixture("composable");
    gripOf(state, "second").focus();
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
