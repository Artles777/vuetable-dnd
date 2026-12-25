interface Point { x: number; y: number; }
interface Bounds { left: number; top: number; right: number; bottom: number; }

function appliesContainment ({ contain, containerType, contentVisibility }: CSSStyleDeclaration) {
  return !!contain && contain !== "none" || /\bsize\b/.test(containerType || "") || !!contentVisibility && contentVisibility !== "visible";
}

export function createColumnPreview (root: HTMLElement, header: HTMLElement, startPoint?: Point, resolveFilterRow?: () => HTMLElement | null) {
  const ownerDocument = root.ownerDocument;
  const ownerWindow = ownerDocument.defaultView;
  let overlay: HTMLDivElement | null = null;
  let stopped = false;
  let pointer: Point | undefined;
  let grabOffset = 0;
  let frame: HTMLDivElement | null = null;
  let allowed: boolean | undefined;

  function feedback () {
    if (!overlay || !frame) return;
    overlay.setAttribute("data-drop-state", allowed === undefined ? "pending" : allowed ? "allowed" : "forbidden");
    const color = allowed === undefined ? "#2563eb" : allowed ? "#15803d" : "#b91c1c";
    frame.style.outlineColor = color;
    const badge = frame.firstElementChild as HTMLElement;
    badge.style.backgroundColor = color;
    badge.textContent = allowed === undefined ? "" : allowed ? "✓" : "×";
  }

  function visible (element: Element) {
    const style = ownerWindow!.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
  }

  function cells (row: Element) {
    return Array.from(row.children).filter(cell => cell.matches("th, td") && !cell.classList.contains("vuetable-th-gutter") &&
      ownerWindow!.getComputedStyle(cell).display !== "none") as HTMLTableCellElement[];
  }

  function tables () {
    return Array.from(root.children).filter(wrapper => wrapper.matches(".vuetable-head-wrapper, .vuetable-body-wrapper"))
      .flatMap(wrapper => Array.from(wrapper.children).filter(element => element.tagName === "TABLE"));
  }

  function column () {
    const row = header.parentElement;
    const filterRow = resolveFilterRow?.() || null;
    if (!row || row.parentElement?.tagName !== "THEAD" || (filterRow || row) !== row.parentElement.lastElementChild || !tables().includes(header.closest("table")!)) return [];
    const headers = cells(row);
    const index = headers.indexOf(header as HTMLTableCellElement);
    if (index < 0 || headers.slice(0, index + 1).some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1)) return [];
    const selected = [header];
    const filterCell = filterRow && cells(filterRow)[index];
    if (filterCell) selected.push(filterCell);
    tables().forEach(table => {
      Array.from(table.children).filter(section => section.matches("tbody.vuetable-body, tfoot")).forEach(section => {
        const rows = Array.from(section.children).filter(element => element.tagName === "TR");
        let occupiedUntil = 0;
        rows.forEach((candidate, rowIndex) => {
          const columns = cells(candidate);
          const covered = rowIndex < occupiedUntil;
          columns.forEach(element => {
            if (element.rowSpan === 0) occupiedUntil = Infinity;
            else if (element.rowSpan > 1) occupiedUntil = Math.max(occupiedUntil, rowIndex + element.rowSpan);
          });
          if (section.tagName === "TBODY" && !candidate.hasAttribute("item-index") || candidate.matches(".blank-row, .vuetable-detail-row")) return;
          const cell = columns[index];
          if (!cell || columns.some(element => element.classList.contains("vuetable-empty-result")) ||
            columns.slice(0, index + 1).some(element => element.colSpan !== 1 || element.rowSpan !== 1) ||
            covered) return;
          selected.push(cell);
        });
      });
    });
    return selected;
  }

  function scrollable (style: CSSStyleDeclaration) {
    const pattern = /auto|scroll|hidden|clip/;
    return { horizontal: pattern.test(style.overflowX || style.overflow), vertical: pattern.test(style.overflowY || style.overflow) };
  }

  function viewportOwned (element: HTMLElement) {
    const { documentElement, body } = ownerDocument;
    if (element === documentElement) return true;
    if (element !== body) return false;
    const rootStyle = ownerWindow!.getComputedStyle(documentElement);
    const { horizontal, vertical } = scrollable(rootStyle);
    return !horizontal && !vertical && !appliesContainment(rootStyle) && !appliesContainment(ownerWindow!.getComputedStyle(body));
  }

  function clipping (cell: HTMLElement, bounds: DOMRect): Bounds | null {
    const clip = { left: Math.max(0, bounds.left), top: Math.max(0, bounds.top), right: Math.min(ownerWindow!.innerWidth, bounds.right), bottom: Math.min(ownerWindow!.innerHeight, bounds.bottom) };
    for (let ancestor = cell.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (!visible(ancestor)) return null;
      const { horizontal, vertical } = scrollable(ownerWindow!.getComputedStyle(ancestor));
      if (!horizontal && !vertical || viewportOwned(ancestor)) continue;
      const rectangle = ancestor.getBoundingClientRect();
      const left = rectangle.left + ancestor.clientLeft;
      const top = rectangle.top + ancestor.clientTop;
      if (horizontal) {
        clip.left = Math.max(clip.left, left);
        clip.right = Math.min(clip.right, ancestor.clientWidth ? left + ancestor.clientWidth : rectangle.right);
      }
      if (vertical) {
        clip.top = Math.max(clip.top, top);
        clip.bottom = Math.min(clip.bottom, ancestor.clientHeight ? top + ancestor.clientHeight : rectangle.bottom);
      }
    }
    return clip.right > clip.left && clip.bottom > clip.top ? clip : null;
  }

  function styles (source: Element, target: HTMLElement | SVGElement) {
    const computed = ownerWindow!.getComputedStyle(source);
    Array.from(computed).forEach(property => target.style.setProperty(property, computed.getPropertyValue(property), "important"));
    override(target, { position: "static", inset: "auto", transform: "none", translate: "none", rotate: "none", scale: "none", animation: "none", transition: "none", "pointer-events": "none" });
  }

  function override (target: HTMLElement | SVGElement, properties: Record<string, string>) {
    Object.entries(properties).forEach(([property, value]) => target.style.setProperty(property, value, "important"));
  }

  function withheld (name: string) {
    return /^(id|style|is|name|form|autofocus|tabindex|contenteditable|draggable|href|src|srcset|srcdoc|action|formaction|data|poster)$/i.test(name) || /^on/i.test(name);
  }

  function clone (source: Node): Node | null {
    if (source.nodeType === 3) return ownerDocument.createTextNode(source.textContent || "");
    if (source.nodeType !== 1) return null;
    const element = source as Element;
    if (/^(script|style|link|meta|base|iframe|frame|frameset|object|embed|applet|template|table|foreignobject|use|animate|animatemotion|animatetransform|set|audio|video|source|track)$/i.test(element.localName) ||
      element.matches(".vuetable-root, .vuetable-column-drag-handle, .vuetable-row-drag-handle, .vuetable-dnd-insertion-marker, .vuetable-column-drag-preview")) return null;
    const name = element.localName.includes("-") ? "span" : element.localName;
    const copy = ownerDocument.createElementNS(element.namespaceURI, name) as HTMLElement | SVGElement;
    Array.from(element.attributes).forEach(attribute => {
      if (withheld(attribute.name) || withheld(attribute.name.slice(attribute.name.lastIndexOf(":") + 1))) return;
      copy.setAttributeNode(attribute.cloneNode() as Attr);
    });
    styles(element, copy);
    Array.from(element.childNodes).forEach(child => {
      const cloned = clone(child);
      if (cloned) copy.appendChild(cloned);
    });
    copy.setAttribute("tabindex", "-1");
    copy.setAttribute("draggable", "false");
    if (element.matches("input, textarea, select, button, option, optgroup, fieldset")) copy.setAttribute("disabled", "");
    if (element.localName === "input") {
      const input = element as HTMLInputElement;
      if (input.type !== "file") (copy as HTMLInputElement).value = input.value;
      (copy as HTMLInputElement).checked = input.checked;
    }
    if (element.localName === "textarea") (copy as HTMLTextAreaElement).value = (element as HTMLTextAreaElement).value;
    if (element.localName === "select") Array.from((element as HTMLSelectElement).options).forEach((option, index) => {
      (copy as HTMLSelectElement).options[index].selected = option.selected;
    });
    if (element.localName === "img") {
      const image = element as HTMLImageElement;
      const source = image.currentSrc || image.src;
      if (/^(https?:|blob:|data:image\/(png|jpeg|gif|webp|avif);)/i.test(source)) copy.setAttribute("src", source);
    }
    return copy;
  }

  function background (cell: HTMLElement) {
    for (let ancestor: HTMLElement | null = cell; ancestor; ancestor = ancestor.parentElement) {
      const color = ownerWindow!.getComputedStyle(ancestor).backgroundColor;
      if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color;
    }
    return "Canvas";
  }

  function refresh () {
    if (!overlay || stopped) return;
    overlay.replaceChildren();
    frame = null;
    if (!root.isConnected || !header.isConnected) return;
    const headerBounds = header.getBoundingClientRect();
    let envelope: Bounds | null = null;
    column().forEach(cell => {
      const bounds = cell.getBoundingClientRect();
      if (!visible(cell) || bounds.width <= 0 || bounds.height <= 0) return;
      const clip = clipping(cell, bounds);
      if (!clip) return;
      envelope = envelope ? { left: Math.min(envelope.left, clip.left), top: Math.min(envelope.top, clip.top), right: Math.max(envelope.right, clip.right), bottom: Math.max(envelope.bottom, clip.bottom) } : clip;
      const fragment = ownerDocument.createElement("div");
      fragment.className = "vuetable-column-drag-preview-fragment";
      Object.assign(fragment.style, { position: "absolute", left: `${clip.left - headerBounds.left}px`, top: `${clip.top}px`, width: `${clip.right - clip.left}px`, height: `${clip.bottom - clip.top}px`, overflow: "hidden", pointerEvents: "none", zIndex: "1" });
      const table = ownerDocument.createElement("table");
      const sourceTable = cell.closest("table")!;
      styles(sourceTable, table);
      override(table, { position: "absolute", left: `${bounds.left - clip.left}px`, top: `${bounds.top - clip.top}px`, margin: "0", width: `${bounds.width}px`, height: `${bounds.height}px`, "min-width": "0", "max-width": "none", "table-layout": "fixed", "border-spacing": "0" });
      const row = table.createTBody().insertRow();
      const copy = clone(cell) as HTMLTableCellElement;
      override(copy, { display: "table-cell", "box-sizing": "border-box", width: `${bounds.width}px`, height: `${bounds.height}px`, "min-width": "0", "max-width": "none", "background-color": background(cell) });
      row.appendChild(copy);
      fragment.appendChild(table);
      overlay!.appendChild(fragment);
    });
    if (envelope) {
      const bounds = envelope as Bounds;
      frame = ownerDocument.createElement("div");
      frame.className = "vuetable-column-drag-preview-frame";
      Object.assign(frame.style, { position: "absolute", left: `${bounds.left - headerBounds.left}px`, top: `${bounds.top}px`, width: `${bounds.right - bounds.left}px`, height: `${bounds.bottom - bounds.top}px`, backgroundColor: "Canvas", outlineWidth: "2px", outlineStyle: "solid", borderRadius: "4px", boxShadow: "0 12px 28px rgba(0,0,0,.32), 0 2px 6px rgba(0,0,0,.2)", overflow: "visible", pointerEvents: "none", zIndex: "auto" });
      const badge = ownerDocument.createElement("span");
      badge.style.cssText = "position:absolute;right:0;top:0;transform:translate(50%,-50%);width:22px;height:22px;border:2px solid Canvas;border-radius:50%;color:white;font:bold 16px/22px sans-serif;text-align:center;pointer-events:none;z-index:2";
      frame.appendChild(badge);
      overlay.appendChild(frame);
      feedback();
    }
  }

  return {
    start (point?: Point) {
      if (stopped || overlay || !ownerWindow || !root.isConnected || !header.isConnected) return;
      const bounds = header.getBoundingClientRect();
      pointer = point || startPoint || { x: bounds.left, y: bounds.top };
      grabOffset = pointer.x - bounds.left;
      overlay = ownerDocument.createElement("div");
      overlay.className = "vuetable-column-drag-preview";
      overlay.setAttribute("aria-hidden", "true");
      overlay.setAttribute("inert", "");
      overlay.style.cssText = `position:fixed;left:${bounds.left}px;top:0;width:0;height:0;pointer-events:none;z-index:2147483646`;
      ownerDocument.body.appendChild(overlay);
      ownerWindow.addEventListener("scroll", refresh, true);
      ownerWindow.addEventListener("resize", refresh);
      refresh();
    },
    move (point: Point) {
      if (!overlay || stopped || !Number.isFinite(point.x)) return;
      pointer = point;
      overlay.style.left = `${pointer.x - grabOffset}px`;
    },
    setAllowed (value: boolean) {
      if (stopped) return;
      allowed = value;
      feedback();
    },
    stop () {
      stopped = true;
      ownerWindow?.removeEventListener("scroll", refresh, true);
      ownerWindow?.removeEventListener("resize", refresh);
      overlay?.remove();
      overlay = null;
      frame = null;
    }
  };
}
