import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "vue";
import { createColumnPreview } from "../src/dnd/columnPreview";

const previews: ReturnType<typeof createColumnPreview>[] = [];

function rectangle (element: Element, left: number, top: number, width: number, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) });
}

function fixture () {
  const root = document.createElement("div");
  root.className = "vuetable-root";
  root.innerHTML = `<div class="vuetable-head-wrapper" style="overflow:hidden"><table><thead>
    <tr class="vuetable-header-groups"><th colspan="2">Group</th></tr>
    <tr><th data-vuetable-column="first">First</th><th id="selected" data-vuetable-column="second" style="font: bold 16px Arial; background: rgb(20, 40, 60); border: 2px solid red; text-align:right; position:sticky; transform:translateX(12px)">Second<button class="vuetable-column-drag-handle">Drag</button></th><th class="vuetable-th-gutter">Gutter</th></tr>
    </thead></table></div>
    <div class="vuetable-body-wrapper" style="overflow:auto"><table><tbody class="vuetable-body">
    <tr item-index="0"><td>A</td><td>Value one</td></tr>
    <tr item-index="1"><td>B</td><td>Value two</td></tr>
    </tbody><tfoot><tr><td>Total</td><td>42</td></tr></tfoot></table></div>`;
  document.body.appendChild(root);
  const headWrapper = root.children[0] as HTMLElement;
  const bodyWrapper = root.children[1] as HTMLElement;
  const header = root.querySelector("#selected") as HTMLTableCellElement;
  rectangle(root, 20, 20, 240, 240);
  rectangle(headWrapper, 20, 20, 240, 60);
  rectangle(bodyWrapper, 20, 80, 240, 180);
  root.querySelectorAll("th, td").forEach(cell => rectangle(cell, 20, 20, 100, 30));
  rectangle(header, 120, 50, 100, 30);
  const cells = Array.from(bodyWrapper.querySelectorAll("tr")).map((row, index) => {
    rectangle(row.children[0], 20, 80 + index * 30, 100, 30);
    rectangle(row.children[1], 120, 80 + index * 30, 100, 30);
    return row.children[1] as HTMLTableCellElement;
  });
  const preview = createColumnPreview(root, header, { x: 145, y: 65 });
  previews.push(preview);
  return { root, headWrapper, bodyWrapper, header, cells, preview };
}

function overlay () {
  return document.body.querySelector(":scope > .vuetable-column-drag-preview") as HTMLElement | null;
}

afterEach(() => {
  previews.splice(0).forEach(preview => preview.stop());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("column drag preview", () => {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const xlinkNamespace = "http://www.w3.org/1999/xlink";

  it("COL2 copies Vue-rendered SVG namespace attributes exactly", () => {
    const state = fixture();
    render(h("svg", { xmlns: svgNamespace, "xmlns:xlink": xlinkNamespace, "xml:space": "preserve", "xml:lang": "en", viewBox: "0 0 8 8", "xlink:title": "Trend" }, [
      h("path", { d: "M0 0h8" }),
      h("a", { "xlink:href": "javascript:alert(1)" }, [h("text", "Open")])
    ]), state.cells[0]);
    const source = state.cells[0].querySelector("svg")!;
    const names = ["xmlns", "xmlns:xlink", "xml:space", "xml:lang", "viewBox", "xlink:title"];
    names.forEach(name => expect(source.hasAttribute(name), name).toBe(true));
    const before = source.outerHTML;
    expect(() => state.preview.start()).not.toThrow();
    const copy = overlay()!.querySelector("svg")!;
    const describeAttribute = (element: Element, name: string) => {
      const attribute = element.getAttributeNode(name)!;
      return [attribute.namespaceURI, attribute.prefix, attribute.localName, attribute.value];
    };
    names.forEach(name => expect(describeAttribute(copy, name), name).toEqual(describeAttribute(source, name)));
    expect(copy.namespaceURI).toBe(svgNamespace);
    expect(copy.querySelector("path")?.getAttribute("d")).toBe("M0 0h8");
    expect(Array.from(copy.querySelector("a")!.attributes).some(attribute => /href/i.test(attribute.name))).toBe(false);
    expect(source.outerHTML).toBe(before);
    render(null, state.cells[0]);
  });

  it("COL2 copies parser-only v-html attribute names while filtering prefixed identity and URL attributes", () => {
    const state = fixture();
    render(h("div", { innerHTML: `<span class="raw" @click="run" [value]="x" data-kept="yes" xml:id="duplicate">Raw</span>
      <svg xmlns="${svgNamespace}" xmlns:xlink="${xlinkNamespace}" xml:lang="en"><a xlink:href="javascript:alert(1)" onclick="alert(1)"><path d="M0 0h8"/></a></svg>` }), state.cells[0]);
    const link = state.cells[0].querySelector("a")!;
    link.setAttributeNS(xlinkNamespace, "alias:href", "javascript:alert(2)");
    expect(Array.from(link.attributes).some(attribute => attribute.localName === "href")).toBe(true);
    expect(() => state.preview.start()).not.toThrow();
    const raw = overlay()!.querySelector(".raw")!;
    expect(raw.getAttribute("@click")).toBe("run");
    expect(raw.getAttribute("[value]")).toBe("x");
    expect(raw.getAttribute("data-kept")).toBe("yes");
    expect(raw.hasAttribute("xml:id")).toBe(false);
    expect(overlay()!.querySelector("svg")!.getAttribute("xml:lang")).toBe("en");
    overlay()!.querySelectorAll("*").forEach(element => Array.from(element.attributes).forEach(attribute => {
      expect(attribute.value).not.toMatch(/javascript:/i);
      expect(attribute.localName).not.toMatch(/^(href|on.*)$/i);
    }));
    render(null, state.cells[0]);
  });

  it.each(["hidden", "collapse"])("COL5 keeps visibility:%s cells in their layout slot", visibility => {
    const state = fixture();
    const body = state.bodyWrapper.querySelector("tbody")!;
    (body.rows[0].cells[0] as HTMLElement).style.visibility = visibility;
    (state.header.previousElementSibling as HTMLElement).style.visibility = visibility;
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect(overlay()?.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")).toHaveLength(4);
  });

  it.each(["hidden", "collapse", "none"])("COL5 does not paint a selected cell that is %s", state => {
    const current = fixture();
    if (state === "none") current.cells[0].style.display = "none";
    else current.cells[0].style.visibility = state;
    current.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue two42");
    expect(overlay()?.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")).toHaveLength(3);
  });

  it("elevates the clipped copies with a separate backing frame and explicit drop feedback", () => {
    const state = fixture();
    const original = state.root.innerHTML;
    state.preview.start();
    const frame = overlay()?.querySelector<HTMLElement>(".vuetable-column-drag-preview-frame");
    expect(frame).not.toBeNull();
    expect(frame!.style.overflow).not.toBe("hidden");
    expect(frame!.style.boxShadow).not.toBe("");
    expect(frame!.style.backgroundColor).not.toBe("");
    expect(frame!.style.outlineWidth).toBe("2px");
    expect(frame!.style.pointerEvents).toBe("none");
    expect(frame!.style.zIndex).toBe("auto");
    expect(overlay()?.querySelector<HTMLElement>(".vuetable-column-drag-preview-fragment")?.style.zIndex).toBe("1");
    expect((frame!.firstElementChild as HTMLElement).style.zIndex).toBe("2");
    state.preview.setAllowed(true);
    expect(overlay()?.getAttribute("data-drop-state")).toBe("allowed");
    expect(frame!.textContent).toBe("✓");
    const allowedColor = frame!.style.outlineColor;
    state.preview.setAllowed(false);
    expect(overlay()?.getAttribute("data-drop-state")).toBe("forbidden");
    expect(frame!.textContent).toBe("×");
    expect(frame!.style.outlineColor).not.toBe(allowedColor);
    expect(state.root.innerHTML).toBe(original);
    state.preview.stop();
    expect(overlay()).toBeNull();
  });
  it("copies the visible header, body and totals without changing the original column", () => {
    const state = fixture();
    const original = state.root.innerHTML;
    expect(overlay()).toBeNull();
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect(overlay()?.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")).toHaveLength(4);
    expect(state.root.innerHTML).toBe(original);
    expect(overlay()?.style.position).toBe("fixed");
    expect(overlay()?.style.pointerEvents).toBe("none");
    expect(overlay()?.getAttribute("aria-hidden")).toBe("true");
    expect(overlay()?.hasAttribute("inert")).toBe(true);
    expect(overlay()?.parentElement).toBe(document.body);
    const copy = overlay()?.querySelector("th") as HTMLElement;
    expect(copy.style.fontFamily).toBe("Arial");
    expect(copy.style.backgroundColor).toBe("rgb(20, 40, 60)");
    expect(copy.style.borderTopWidth).toBe("2px");
    expect(copy.style.textAlign).toBe("right");
    expect(copy.style.position).toBe("static");
    expect(copy.style.transform).toBe("none");
    expect(copy.style.animation).toBe("none");
  });

  it("sanitizes clones, retains live control values and disables interaction", () => {
    const state = fixture();
    state.cells[0].innerHTML = `<a id="link" href="javascript:alert(1)" onclick="alert(1)" tabindex="0">Link</a>
      <script>bad()</script><iframe srcdoc="bad"></iframe><object data="bad"></object><embed src="bad"><style>.unused-preview-target{display:none}</style>
      <svg><foreignObject>bad</foreignObject><script>bad()</script><path d="M0 0h8" /></svg>
      <input id="input" value="initial" autofocus onfocus="alert(1)"><textarea>initial</textarea><select><option>Initial</option><option>Current</option></select>
      <button class="vuetable-row-drag-handle">Row drag</button><span contenteditable="true" draggable="true">Editable</span>`;
    const input = state.cells[0].querySelector("input")!;
    input.value = "Current input";
    const textarea = state.cells[0].querySelector("textarea")!;
    textarea.value = "Current textarea";
    state.cells[0].querySelector("select")!.selectedIndex = 1;
    state.preview.start();
    const copy = overlay()!;
    expect(copy.querySelector("script, iframe, object, embed, style, foreignObject, .vuetable-row-drag-handle, .vuetable-column-drag-handle, [id], [onclick], [onfocus], [href], [autofocus], [contenteditable=true], [draggable=true]")).toBeNull();
    expect(copy.querySelector("path")?.getAttribute("d")).toBe("M0 0h8");
    expect(copy.querySelector("input")?.value).toBe("Current input");
    expect(copy.querySelector("textarea")?.value).toBe("Current textarea");
    expect(copy.querySelector("select")?.value).toBe("Current");
    copy.querySelectorAll("input, textarea, select").forEach(control => {
      expect((control as HTMLInputElement).disabled).toBe(true);
      expect((control as HTMLElement).tabIndex).toBe(-1);
    });
    expect(input.disabled).toBe(false);
    expect(input.id).toBe("input");
  });

  it("skips detail, empty, blank, nested and ambiguous spanning rows including preceding footer spans", () => {
    const state = fixture();
    const body = state.bodyWrapper.querySelector("tbody")!;
    body.insertAdjacentHTML("beforeend", `<tr class="vuetable-detail-row"><td>Detail</td><td>Detail selected</td></tr>
      <tr><td class="vuetable-empty-result" colspan="2">Empty</td></tr>
      <tr class="blank-row"><td>Padding</td><td>Padding selected</td></tr>
      <tr item-index="2"><td colspan="2">Spanning</td><td>Wrong index</td></tr>`);
    state.cells[0].insertAdjacentHTML("beforeend", "<table><tbody><tr><td>Nested one</td><td>Nested two</td></tr></tbody></table>");
    state.bodyWrapper.querySelector("tfoot")!.insertAdjacentHTML("beforeend", "<tr><td colspan=2>Footer span</td><td>Wrong footer</td></tr>");
    state.root.querySelectorAll("td").forEach(cell => {
      if (!state.cells.includes(cell)) rectangle(cell, 120, 80, 100, 30);
    });
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect(overlay()?.querySelectorAll("table table")).toHaveLength(0);
  });

  it("uses visible leaf positions without hidden headers or scrollbar gutters", () => {
    const state = fixture();
    const hidden = document.createElement("th");
    hidden.textContent = "Hidden";
    hidden.style.display = "none";
    state.header.parentElement!.prepend(hidden);
    rectangle(hidden, 20, 50, 50, 30);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
  });

  it("supports the inline header table and resolves transparent cell backgrounds from its row", () => {
    const state = fixture();
    const bodyTable = state.bodyWrapper.querySelector("table")!;
    bodyTable.prepend(state.header.closest("thead")!);
    state.headWrapper.remove();
    rectangle(state.bodyWrapper, 20, 20, 240, 240);
    state.cells[0].parentElement!.style.backgroundColor = "rgb(10, 20, 30)";
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect((overlay()?.querySelector("td") as HTMLElement).style.backgroundColor).toBe("rgb(10, 20, 30)");
  });

  it("does not select cells covered by a preceding rowspan or non-data rows", () => {
    const state = fixture();
    state.cells[0].parentElement!.children[0].setAttribute("rowspan", "2");
    state.bodyWrapper.querySelector("tbody")!.insertAdjacentHTML("beforeend", "<tr><td>Custom detail</td><td>Not data</td></tr>");
    state.preview.start();
    expect(overlay()?.textContent).toBe("Second42");
  });

  it.each([64, 128])("PREVIEW-PERF-01 reads each row's cell styles once per refresh for %i rows", rowCount => {
    const state = fixture();
    const body = state.bodyWrapper.querySelector("tbody")!;
    body.innerHTML = Array.from({ length: rowCount }, (_, index) => `<tr item-index="${index}"><td>First ${index}</td><td>Second ${index}</td></tr>`).join("");
    const firstCells = new Set(Array.from(body.rows, row => row.cells[0]));
    const computedStyle = vi.spyOn(window, "getComputedStyle");
    const checkReads = () => {
      expect(computedStyle.mock.calls.filter(([element]) => firstCells.has(element as HTMLTableCellElement))).toHaveLength(rowCount);
      computedStyle.mockClear();
    };
    state.preview.start();
    checkReads();
    window.dispatchEvent(new Event("scroll"));
    checkReads();
    window.dispatchEvent(new Event("resize"));
    checkReads();
  });

  it.each([2, 0])("retains conservative suppression from skipped rows with rowspan %i", rowSpan => {
    const state = fixture();
    const body = state.bodyWrapper.querySelector("tbody")!;
    body.insertAdjacentHTML("afterbegin", `<tr class="vuetable-detail-row"><td>Detail</td><td>Detail value</td><td rowspan="${rowSpan}">Span after selected column</td></tr>`);
    state.preview.start();
    expect(overlay()?.textContent).toBe(rowSpan === 0 ? "Second42" : "SecondValue two42");
  });

  it("preserves live multiple selections and image content without copying executable URLs", () => {
    const state = fixture();
    state.cells[0].innerHTML = '<select multiple><option>One</option><option>Two</option><option>Three</option></select><img alt="photo" src="https://example.test/photo.png"><a href="javascript:bad()">Unsafe link</a>';
    const options = state.cells[0].querySelectorAll("option");
    options[0].selected = true;
    options[2].selected = true;
    state.preview.start();
    const selected = Array.from(overlay()!.querySelector("select")!.selectedOptions).map(option => option.value);
    expect(selected).toEqual(["One", "Three"]);
    expect(overlay()?.querySelector("img")?.getAttribute("src")).toBe("https://example.test/photo.png");
    expect(overlay()?.querySelector("a")?.hasAttribute("href")).toBe(false);
  });

  it("keeps clone layout overrides authoritative over sticky source rules", () => {
    const state = fixture();
    state.header.style.setProperty("position", "sticky", "important");
    state.header.style.setProperty("transform", "translateX(12px)", "important");
    state.preview.start();
    const copy = overlay()?.querySelector("th") as HTMLElement;
    expect(copy.style.getPropertyPriority("position")).toBe("important");
    expect(copy.style.getPropertyPriority("transform")).toBe("important");
    expect(copy.style.getPropertyPriority("width")).toBe("important");
  });

  it("clips fragments against the viewport and each independent scroll region", () => {
    const state = fixture();
    rectangle(state.headWrapper, 140, 20, 70, 60);
    rectangle(state.bodyWrapper, 100, 95, 160, 45);
    rectangle(state.cells[0], 120, 80, 100, 30);
    rectangle(state.cells[1], 120, 110, 100, 30);
    rectangle(state.cells[2], 120, 140, 100, 30);
    state.preview.start();
    const fragments = Array.from(overlay()!.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")) as HTMLElement[];
    expect(fragments).toHaveLength(3);
    expect(fragments[0].style.width).toBe("70px");
    expect(fragments[0].style.left).toBe("20px");
    expect(fragments[1].style.height).toBe("15px");
    expect(fragments[1].style.top).toBe("95px");
    expect(fragments[1].style.overflow).toBe("hidden");
    expect(fragments[2].style.height).toBe("30px");
    state.preview.stop();
    const next = createColumnPreview(state.root, state.header);
    previews.push(next);
    rectangle(state.bodyWrapper, 0, 0, 2000, 2000);
    rectangle(state.cells[0], 120, -10, 100, 30);
    rectangle(state.cells[1], 120, window.innerHeight - 10, 100, 30);
    next.start();
    const clipped = Array.from(overlay()!.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")) as HTMLElement[];
    expect(clipped[1].style.top).toBe("0px");
    expect(clipped[1].style.height).toBe("20px");
    expect(clipped[2].style.height).toBe("10px");
  });

  it("clips at scrollport client edges and the viewport horizontal edge", () => {
    const state = fixture();
    rectangle(state.headWrapper, 0, 20, 2000, 60);
    rectangle(state.header, window.innerWidth - 20, 50, 100, 30);
    rectangle(state.bodyWrapper, 100, 80, 120, 100);
    Object.defineProperties(state.bodyWrapper, {
      clientLeft: { configurable: true, value: 2 },
      clientTop: { configurable: true, value: 3 },
      clientWidth: { configurable: true, value: 90 },
      clientHeight: { configurable: true, value: 70 }
    });
    rectangle(state.cells[0], 95, 80, 100, 30);
    rectangle(state.cells[1], 120, 140, 100, 30);
    rectangle(state.cells[2], 120, 180, 100, 30);
    state.preview.start();
    const fragments = Array.from(overlay()!.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")) as HTMLElement[];
    expect(fragments).toHaveLength(3);
    expect(fragments[0].style.width).toBe("20px");
    expect(fragments[1].style.width).toBe("90px");
    expect(fragments[1].style.top).toBe("83px");
    expect(fragments[1].style.height).toBe("27px");
    expect(fragments[2].style.height).toBe("13px");
  });

  it("excludes disconnected sources and never imports nested component columns", () => {
    const state = fixture();
    const nested = fixture();
    state.cells[0].appendChild(nested.root);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect(overlay()?.querySelectorAll(":scope > .vuetable-column-drag-preview-fragment")).toHaveLength(4);
    state.root.remove();
    window.dispatchEvent(new Event("scroll"));
    expect(overlay()?.children).toHaveLength(0);
    state.preview.stop();
    const next = createColumnPreview(state.root, state.header);
    previews.push(next);
    next.start();
    expect(overlay()).toBeNull();
  });

  it("never copies insertion markers or preview overlays from source content", () => {
    const state = fixture();
    state.cells[0].insertAdjacentHTML("beforeend", '<div class="vuetable-dnd-insertion-marker">Marker</div><div class="vuetable-column-drag-preview">Overlay</div>');
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two42");
    expect(overlay()?.querySelector(".vuetable-dnd-insertion-marker, .vuetable-column-drag-preview")).toBeNull();
  });

  it("tracks only horizontal movement with the initial grab offset and accepts a start point override", () => {
    const state = fixture();
    state.preview.move({ x: 999, y: 999 });
    expect(overlay()).toBeNull();
    state.preview.start();
    state.preview.move({ x: 195, y: 400 });
    expect(overlay()?.style.left).toBe("170px");
    expect(overlay()?.firstElementChild?.getAttribute("style")).toContain("top: 50px");
    state.preview.start({ x: 500, y: 500 });
    expect(document.querySelectorAll(".vuetable-column-drag-preview")).toHaveLength(1);
    expect(overlay()?.style.left).toBe("170px");
    state.preview.stop();
    const next = createColumnPreview(state.root, state.header);
    previews.push(next);
    next.start({ x: 150, y: 60 });
    next.move({ x: 200, y: 10 });
    expect(overlay()?.style.left).toBe("170px");
  });

  it("refreshes geometry and clipping on captured scroll and resize without moving the grab point", () => {
    const state = fixture();
    state.preview.start();
    state.preview.move({ x: 195, y: 65 });
    rectangle(state.header, 100, 35, 100, 30);
    rectangle(state.cells[0], 100, 60, 100, 30);
    rectangle(state.bodyWrapper, 20, 80, 240, 180);
    state.bodyWrapper.dispatchEvent(new Event("scroll"));
    expect(overlay()?.style.left).toBe("170px");
    expect((overlay()?.children[0] as HTMLElement).style.top).toBe("35px");
    expect((overlay()?.children[1] as HTMLElement).style.top).toBe("80px");
    expect((overlay()?.children[1] as HTMLElement).style.height).toBe("10px");
    rectangle(state.headWrapper, 20, 20, 150, 60);
    window.dispatchEvent(new Event("resize"));
    expect((overlay()?.children[0] as HTMLElement).style.width).toBe("70px");
  });

  it("removes overlay and listeners permanently on repeated stop including stop before start", async () => {
    const state = fixture();
    state.preview.start();
    const measure = vi.spyOn(state.header, "getBoundingClientRect");
    measure.mockClear();
    state.preview.stop();
    state.preview.stop();
    state.preview.start();
    state.preview.move({ x: 200, y: 60 });
    document.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("resize"));
    await Promise.resolve();
    expect(overlay()).toBeNull();
    expect(measure).not.toHaveBeenCalled();
    const next = createColumnPreview(state.root, state.header);
    previews.push(next);
    next.stop();
    next.start();
    expect(overlay()).toBeNull();
  });
});

describe("viewport-propagated overflow", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  function scrolledPage (scrolled: number) {
    const state = fixture();
    rectangle(document.documentElement, 0, -scrolled, 1000, 3000);
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768);
    rectangle(document.body, 0, -scrolled, 1000, 768);
    return state;
  }

  function contain (target: Element, property = "contain", value = "paint") {
    const native = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation(element => {
      const style = native(element);
      if (element === target) Object.defineProperty(style, property, { configurable: true, value });
      return style;
    });
  }

  const fragments = () => Array.from(overlay()!.querySelectorAll<HTMLElement>(":scope > .vuetable-column-drag-preview-fragment"));
  const complete = "SecondValue oneValue two42";

  it.each((["documentElement", "body"] as const).flatMap(owner => ["auto", "scroll", "hidden"].map(overflow => ({ owner, overflow }))))("does not clip against a scrolled $owner whose $overflow overflow belongs to the viewport", ({ owner, overflow }) => {
    const state = scrolledPage(1000);
    document[owner].style.overflow = overflow;
    state.preview.start();
    expect(overlay()?.textContent).toBe(complete);
    expect(fragments().map(fragment => [fragment.style.top, fragment.style.height])).toEqual([["50px", "30px"], ["80px", "30px"], ["110px", "30px"], ["140px", "30px"]]);
  });

  it("keeps the preview painted while the page scrolls during a drag", () => {
    const state = scrolledPage(0);
    document.documentElement.style.overflowY = "scroll";
    state.preview.start();
    expect(overlay()?.textContent).toBe(complete);
    rectangle(document.documentElement, 0, -1000, 1000, 3000);
    rectangle(document.body, 0, -1000, 1000, 768);
    document.dispatchEvent(new Event("scroll"));
    expect(overlay()?.textContent).toBe(complete);
  });

  it("still clips to the viewport itself", () => {
    const state = scrolledPage(1000);
    document.documentElement.style.overflow = "auto";
    rectangle(state.cells[1], 120, window.innerHeight - 10, 100, 30);
    rectangle(state.cells[2], 120, window.innerHeight + 10, 100, 30);
    rectangle(state.bodyWrapper, 20, 80, 240, 3000);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two");
    expect(fragments()[2].style.height).toBe("10px");
  });

  it.each(["overflowX", "overflowY"] as const)("clips to a body that keeps its own scrollport because the root sets %s", axis => {
    const state = scrolledPage(1000);
    document.documentElement.style[axis] = "hidden";
    document.body.style.overflow = "auto";
    rectangle(document.body, 0, 0, 1000, 100);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue one");
    expect(fragments()[1].style.height).toBe("20px");
  });

  it.each(["documentElement", "body"] as const)("clips to the body when containment on %s stops propagation", owner => {
    const state = scrolledPage(1000);
    document.body.style.overflow = "auto";
    contain(document[owner]);
    rectangle(document.body, 0, 0, 1000, 100);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue one");
    expect(fragments()[1].style.height).toBe("20px");
  });

  it.each((["documentElement", "body"] as const).flatMap(owner => [
    ["containerType", "inline-size"], ["containerType", "size"], ["containerType", "inline-size scroll-state"], ["contentVisibility", "auto"]
  ].map(([property, value]) => ({ owner, property, value }))))("DND-REV-001 clips to the body when $property $value on $owner contains it implicitly", ({ owner, property, value }) => {
    const state = scrolledPage(1000);
    document.body.style.overflow = "auto";
    contain(document[owner], property, value);
    rectangle(document.body, 0, 0, 1000, 85);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue one");
    expect(fragments().map(fragment => [fragment.style.top, fragment.style.height])).toEqual([["50px", "30px"], ["80px", "5px"]]);
  });

  it.each((["documentElement", "body"] as const).flatMap(owner => [
    ["containerType", "normal"], ["containerType", "scroll-state"], ["contentVisibility", "visible"]
  ].map(([property, value]) => ({ owner, property, value }))))("DND-REV-001 keeps body overflow on the viewport for $property $value on $owner", ({ owner, property, value }) => {
    const state = scrolledPage(1000);
    document.body.style.overflow = "auto";
    contain(document[owner], property, value);
    state.preview.start();
    expect(overlay()?.textContent).toBe(complete);
  });

  it.each(["documentElement", "body"] as const)("keeps nested scrollports as clips beneath a propagating %s", owner => {
    const state = scrolledPage(1000);
    document[owner].style.overflow = "auto";
    rectangle(state.bodyWrapper, 20, 95, 240, 30);
    state.preview.start();
    expect(overlay()?.textContent).toBe("SecondValue oneValue two");
    expect(fragments().slice(1).map(fragment => [fragment.style.top, fragment.style.height])).toEqual([["95px", "15px"], ["110px", "15px"]]);
  });
});
