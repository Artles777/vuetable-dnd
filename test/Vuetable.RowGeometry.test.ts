import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Vuetable } from "vuetable-next/vue3";
import { useRowDrag } from "../src/dnd";

const drivers = vi.hoisted(() => ({ instances: [] as any[] }));
vi.mock("sortablejs", () => ({ default: class {
  destroy = vi.fn();

  constructor (body: HTMLElement, public options: any) { drivers.instances.push(this); }
} }));

enableAutoUnmount(afterEach);
afterEach(() => { vi.restoreAllMocks(); drivers.instances.length = 0; });

const rectangle = (top: number, height: number) => ({ left: 0, right: 300, top, bottom: top + height, width: 300, height }) as DOMRect;

function pointer (type: string, clientY: number, clientX = 100) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  if (type.startsWith("touch")) {
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX, clientY }] });
    Object.defineProperty(event, "changedTouches", { value: [{ clientX, clientY }] });
  }
  return event;
}

async function fixture (heights: number[], withDetails = false, accept = false) {
  const rows = ref(heights.map((height, index) => ({ id: index + 1, name: `row-${index + 1}` })));
  const table = ref<any>(null);
  const onReorder = vi.fn(event => { if (accept) rows.value = event.rows; });
  let controller: ReturnType<typeof useRowDrag>;
  const wrapper = mount(defineComponent({ setup () {
    controller = useRowDrag(table, { onReorder, canDrag: row => row.id !== 2 });
    return () => h(Vuetable, { ref: table, apiMode: false, data: rows.value, fields: ["__handle", "name"],
      ...(withDetails ? { detailRowComponent: defineComponent({ props: ["rowData"], setup: props => () => h("span", `detail-${props.rowData.id}`) }) } : {}) });
  } }), { attachTo: document.body, global: { stubs: { transition: false } } });
  await flushPromises();
  if (withDetails) {
    table.value.showDetailRow(1);
    table.value.showDetailRow(3);
    await flushPromises();
  }
  const body = wrapper.find("tbody").element as HTMLElement;
  const main = Array.from(body.children).filter(row => row.matches("tr[item-index]")) as HTMLElement[];
  const boxes = new Map<HTMLElement, DOMRect>();
  let top = 0;
  Array.from(body.children).filter(row => row.tagName === "TR").forEach(row => {
    const index = main.indexOf(row as HTMLElement);
    const height = index >= 0 ? heights[index] : 60;
    boxes.set(row as HTMLElement, rectangle(top, height));
    vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => boxes.get(row as HTMLElement)!);
    top += height;
  });
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(rectangle(0, top));
  const driver = drivers.instances.at(-1);
  const marker = () => document.querySelector<HTMLElement>(".vuetable-dnd-insertion-marker");
  const hit = (clientY: number) => [...boxes].find(([, bounds]) => clientY >= bounds.top && clientY <= bounds.bottom)?.[0] || body;
  const choose = (index: number, grabOffset: number, touch = false) => {
    const item = main[index];
    const originalEvent = pointer(touch ? "touchstart" : "mousedown", boxes.get(item)!.top + grabOffset);
    driver.options.onChoose({ item, originalEvent });
    driver.options.onStart({ item });
    return item;
  };
  const dispatch = (type: string, clientY: number, target = hit(clientY), clientX = 100) => {
    const event = pointer(type, clientY, clientX);
    target.dispatchEvent(event);
    return event;
  };
  return { wrapper, body, main, boxes, driver, marker, choose, dispatch, rows, table, onReorder, controller: controller! };
}

describe("row translated-edge geometry", () => {
  it.each([20, 120].flatMap(sourceHeight => [20, 120].flatMap(neighbourHeight => [1, sourceHeight / 2, sourceHeight - 1].flatMap(grab => [false, true].map(reverse => ({ sourceHeight, neighbourHeight, grab, reverse }))))))(
    "crosses half the smaller height with source=$sourceHeight neighbour=$neighbourHeight grab=$grab reverse=$reverse", async ({ sourceHeight, neighbourHeight, grab, reverse }) => {
      const state = await fixture(reverse ? [neighbourHeight, 30, sourceHeight] : [sourceHeight, neighbourHeight, 30]);
      const source = reverse ? 2 : 0;
      const neighbour = 1;
      if (reverse) {
        state.boxes.set(state.main[1], rectangle(neighbourHeight, neighbourHeight));
        state.boxes.set(state.main[2], rectangle(neighbourHeight * 2, sourceHeight));
        vi.mocked(state.body.getBoundingClientRect).mockReturnValue(rectangle(0, neighbourHeight * 2 + sourceHeight));
      }
      const item = state.choose(source, grab);
      const original = Array.from(state.body.childNodes);
      const initialY = state.boxes.get(item)!.top + grab;
      const threshold = Math.min(sourceHeight, neighbourHeight) / 2;
      const direction = reverse ? -1 : 1;
      state.dispatch("mousemove", initialY + direction * (threshold - 1));
      expect(state.marker()?.style.display).toBe("none");
      state.dispatch("mousemove", initialY + direction * threshold);
      expect(state.marker()?.style.display).toBe("block");
      expect(state.marker()?.style.top).toBe(`${reverse ? state.boxes.get(state.main[neighbour])!.top : state.boxes.get(state.main[neighbour])!.bottom}px`);
      expect(Array.from(state.body.childNodes)).toEqual(original);
      expect(state.onReorder).not.toHaveBeenCalled();
      state.dispatch("mouseup", initialY + direction * threshold);
      state.driver.options.onEnd({ item });
      expect(state.onReorder).toHaveBeenCalledTimes(1);
      expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: source, newIndex: neighbour });
    });

  it.each(["mousemove", "pointermove", "dragover", "touchmove"])("keeps the original grab offset through %s and accepts only its release", async type => {
    const state = await fixture([80, 20, 40]);
    const item = state.choose(0, 1, type === "touchmove");
    state.dispatch(type, 10);
    expect(state.marker()?.style.display).toBe("none");
    state.dispatch(type, 11);
    expect(state.marker()?.style.top).toBe("100px");
    expect(state.onReorder).not.toHaveBeenCalled();
    const release = type === "touchmove" ? "touchend" : type === "dragover" ? "drop" : "mouseup";
    state.driver.options.onEnd({ item, originalEvent: state.dispatch(release, 11) });
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: 0, newIndex: 1 });
  });

  it("reverses symmetrically and clears a candidate at the initial position", async () => {
    const state = await fixture([30, 80, 40, 30]);
    const item = state.choose(2, 20);
    state.dispatch("mousemove", 145);
    expect(state.marker()?.style.top).toBe("180px");
    state.dispatch("mousemove", 130);
    expect(state.marker()?.style.display).toBe("none");
    state.dispatch("mousemove", 110);
    expect(state.marker()?.style.top).toBe("30px");
    state.dispatch("mouseup", 110);
    state.driver.options.onEnd({ item });
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: 2, newIndex: 1 });
  });

  it.each([
    { source: 0, scroll: -80, clientY: 10, newIndex: 2, marker: "40px" },
    { source: 0, scroll: -80, clientY: 5, newIndex: 2, marker: "40px" },
    { source: 4, scroll: 80, clientY: 170, newIndex: 2, marker: "160px" },
    { source: 4, scroll: 80, clientY: 175, newIndex: 2, marker: "160px" },
    { source: 2, scroll: -40, clientY: 50, newIndex: null, marker: null }
  ])("follows the scrolled source instead of the pickup pointer ($source, $scroll, $clientY)", async ({ source, scroll, clientY, newIndex, marker }) => {
    const state = await fixture([40, 40, 40, 40, 40]);
    const item = state.choose(source, 10);
    state.boxes.forEach((bounds, row) => state.boxes.set(row, rectangle(bounds.top + scroll, bounds.height)));
    vi.mocked(state.body.getBoundingClientRect).mockReturnValue(rectangle(scroll, 200));
    state.dispatch("mousemove", clientY);
    expect(state.marker()?.style.display).toBe(marker ? "block" : "none");
    if (marker) expect(state.marker()?.style.top).toBe(marker);
    state.dispatch("mouseup", clientY);
    state.driver.options.onEnd({ item });
    if (newIndex === null) expect(state.onReorder).not.toHaveBeenCalled();
    else expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: source, newIndex });
  });

  it("keeps variable heights and detail blocks when the page scrolls during a drag", async () => {
    const state = await fixture([40, 80, 40], true);
    const item = state.choose(0, 30);
    state.boxes.forEach((bounds, row) => state.boxes.set(row, rectangle(bounds.top - 150, bounds.height)));
    vi.mocked(state.body.getBoundingClientRect).mockReturnValue(rectangle(-150, 280));
    state.dispatch("mousemove", 40);
    expect(state.marker()?.style.top).toBe("130px");
    state.dispatch("mouseup", 40);
    state.driver.options.onEnd({ item });
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: 0, newIndex: 2 });
  });

  it.each(["outside", "nested", "detail", "blank", "clipped"])("rejects a %s release instead of committing the last hover", async obstacle => {
    const state = await fixture([40, 40, 40], obstacle === "detail");
    const item = state.choose(0, 10);
    state.dispatch("mousemove", obstacle === "detail" ? 131 : 31);
    expect(state.marker()?.style.display).toBe("block");
    let target: Element = state.main[0];
    let clientY = 31;
    let clientX = 100;
    if (obstacle === "outside") { target = document.body; clientX = 500; }
    if (obstacle === "nested") {
      const nested = document.createElement("table");
      nested.innerHTML = "<tbody><tr><td>nested</td></tr></tbody>";
      state.main[0].firstElementChild!.appendChild(nested);
      target = nested.querySelector("td")!;
    }
    if (obstacle === "detail") { target = state.main[0].nextElementSibling!; clientY = 70; }
    if (obstacle === "blank") {
      target = document.createElement("tr");
      target.className = "blank-row";
      state.body.appendChild(target);
    }
    if (obstacle === "clipped") {
      const clip = state.wrapper.find(".vuetable-body-wrapper").element as HTMLElement;
      clip.style.overflow = "hidden";
      vi.spyOn(clip, "getBoundingClientRect").mockReturnValue(rectangle(0, 30));
    }
    state.dispatch("mouseup", clientY, target as HTMLElement, clientX);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.marker()).toBeNull();
  });

  it.each(["source", "neighbour", "detail", "replacement"])("invalidates %s geometry before committing and allows recovery", async change => {
    const state = await fixture([40, 40, 40], change === "detail");
    const item = state.choose(0, 10);
    state.dispatch("mousemove", change === "detail" ? 131 : 31);
    expect(state.marker()?.style.display).toBe("block");
    const changed = change === "detail" ? item.nextElementSibling as HTMLElement : state.main[change === "source" ? 0 : 1];
    const previous = state.boxes.get(changed)!;
    if (change === "replacement") changed.replaceWith(changed.cloneNode(true));
    else state.boxes.set(changed, rectangle(previous.top, previous.height + 5));
    state.dispatch("mouseup", 110);
    state.driver.options.onEnd({ item });
    expect(state.onReorder).not.toHaveBeenCalled();
    expect(state.marker()).toBeNull();
    expect(state.driver.destroy).toHaveBeenCalled();
    state.boxes.set(changed, previous);
    await flushPromises();
    const rebound = drivers.instances.at(-1);
    rebound.options.onChoose({ item, originalEvent: pointer("mousedown", 10) });
    rebound.options.onStart({ item });
    state.dispatch("mouseup", change === "detail" ? 131 : 31);
    rebound.options.onEnd({ item });
    expect(state.onReorder).toHaveBeenCalledTimes(1);
  });

  it("keeps expanded details with their owner and places the marker after its full block", async () => {
    const state = await fixture([40, 40, 40], true, true);
    const item = state.choose(0, 10);
    const original = Array.from(state.body.childNodes);
    state.dispatch("mousemove", 131);
    expect(state.marker()?.style.top).toBe("240px");
    expect(Array.from(state.body.childNodes)).toEqual(original);
    state.dispatch("mouseup", 131);
    state.driver.options.onEnd({ item });
    expect(state.onReorder.mock.calls[0][0]).toMatchObject({ oldIndex: 0, newIndex: 2 });
    await nextTick();
    await flushPromises();
    const main = state.wrapper.findAll("tr[item-index]");
    expect(main.map(row => row.text())).toEqual([expect.stringContaining("row-2"), expect.stringContaining("row-3"), expect.stringContaining("row-1")]);
    expect(main[1].element.nextElementSibling?.textContent).toBe("detail-3");
    expect(main[2].element.nextElementSibling?.textContent).toBe("detail-1");
  });

  it.each((["documentElement", "body"] as const).flatMap(owner => [
    { property: "containerType", value: "inline-size", clipped: true },
    { property: "containerType", value: "size", clipped: true },
    { property: "contentVisibility", value: "auto", clipped: true },
    { property: "containerType", value: "normal", clipped: false },
    { property: "containerType", value: "scroll-state", clipped: false }
  ].map(scenario => ({ owner, ...scenario }))))("DND-REV-001 decides whether the page body clips insertion from $property $value on $owner", async ({ owner, property, value, clipped }) => {
    const state = await fixture([40, 40, 40]);
    const native = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(element => {
      const style = native(element);
      if (element === document[owner]) Object.defineProperty(style, property, { configurable: true, value });
      return style;
    });
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(rectangle(0, 85));
    document.body.style.overflow = "auto";
    try {
      const item = state.choose(0, 10);
      state.dispatch("mousemove", 80);
      expect(state.marker()?.style.display).toBe("block");
      state.dispatch("mousemove", 110);
      expect(state.marker()?.style.display).toBe(clipped ? "none" : "block");
      state.dispatch("mouseup", 110);
      state.driver.options.onEnd({ item });
      expect(state.onReorder).toHaveBeenCalledTimes(clipped ? 0 : 1);
    } finally { document.body.removeAttribute("style"); }
  });
});
