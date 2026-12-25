interface Point { x: number; y: number; }
interface Candidate { index: number; left: number; top: number; width: number; height: number; }

const clips = (overflow: string) => /auto|scroll|hidden|clip/.test(overflow);

function appliesContainment ({ contain, containerType, contentVisibility }: CSSStyleDeclaration) {
  return !!contain && contain !== "none" || /\bsize\b/.test(containerType || "") || !!contentVisibility && contentVisibility !== "visible";
}

function scrollsViewport (element: HTMLElement, ownerWindow: Window) {
  const { body, documentElement: root } = element.ownerDocument;
  if (element === root) return true;
  if (element !== body || body.parentElement !== root) return false;
  const rootStyle = ownerWindow.getComputedStyle(root);
  if (clips(rootStyle.overflowX || rootStyle.overflow) || clips(rootStyle.overflowY || rootStyle.overflow)) return false;
  return !appliesContainment(rootStyle) && !appliesContainment(ownerWindow.getComputedStyle(body));
}

function visibleBounds (element: HTMLElement) {
  const ownerWindow = element.ownerDocument.defaultView;
  if (!ownerWindow) return null;
  const rectangle = element.getBoundingClientRect();
  const bounds = { left: Math.max(0, rectangle.left), right: Math.min(ownerWindow.innerWidth, rectangle.right), top: Math.max(0, rectangle.top), bottom: Math.min(ownerWindow.innerHeight, rectangle.bottom) };
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    const style = ownerWindow.getComputedStyle(ancestor);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return null;
    if (ancestor === element) continue;
    const horizontal = clips(style.overflowX || style.overflow);
    const vertical = clips(style.overflowY || style.overflow);
    if (!horizontal && !vertical || scrollsViewport(ancestor, ownerWindow)) continue;
    const clip = ancestor.getBoundingClientRect();
    const left = clip.left + ancestor.clientLeft;
    const top = clip.top + ancestor.clientTop;
    if (horizontal) {
      bounds.left = Math.max(bounds.left, left);
      bounds.right = Math.min(bounds.right, ancestor.clientWidth ? left + ancestor.clientWidth : clip.right);
    }
    if (vertical) {
      bounds.top = Math.max(bounds.top, top);
      bounds.bottom = Math.min(bounds.bottom, ancestor.clientHeight ? top + ancestor.clientHeight : clip.bottom);
    }
  }
  return bounds.right > bounds.left && bounds.bottom > bounds.top ? bounds : null;
}

export function columnFilterRow (header: HTMLElement, columnCount: number): HTMLElement | null {
  const row = header.nextElementSibling as HTMLElement | null;
  if (!row || row.nextElementSibling || row.tagName !== "TR" || header.parentElement?.tagName !== "THEAD" ||
    !row.classList.contains("vuetable-filter-row") || header.classList.contains("vuetable-filter-row")) return null;
  const isGutter = (cell: Element) => cell.classList.contains("vuetable-th-gutter");
  const members = Array.from(row.children) as HTMLTableCellElement[];
  const gutters = members.filter(isGutter);
  if (gutters.length > 1 || gutters.length !== Array.from(header.children).filter(isGutter).length ||
    gutters.some(cell => cell.tagName !== "TH" || cell !== row.lastElementChild || cell.colSpan !== 1 || cell.rowSpan !== 1)) return null;
  const filters = members.filter(cell => !isGutter(cell));
  return filters.length === columnCount && filters.every(cell => cell.tagName === "TD" && cell.classList.contains("vuetable-filter-cell") &&
    cell.colSpan === 1 && cell.rowSpan === 1) ? row : null;
}

export function columnInsertionCandidate (root: HTMLElement, header: HTMLElement, cells: HTMLElement[], item: HTMLElement, point: Point, target: Element | null,
  source: { left: number; right: number; pointerX: number; firstIndex: number; lastIndex: number }): (Candidate & { related: number }) | null {
  if (!root.isConnected || !header.isConnected || !target || !root.contains(target)) return null;
  const targetTable = target.closest("table");
  const wrapper = targetTable?.parentElement;
  if (!targetTable || wrapper?.parentElement !== root || !wrapper.matches(".vuetable-head-wrapper, .vuetable-body-wrapper")) return null;
  const cell = target.closest("th, td") as HTMLTableCellElement | null;
  const row = cell?.parentElement;
  const section = row?.parentElement;
  if (!cell || !row || !section || section.parentElement !== targetTable || row.tagName !== "TR" || cell.classList.contains("vuetable-th-gutter")) return null;
  if (row !== header && row !== columnFilterRow(header, cells.length) &&
    !(section.matches("tbody.vuetable-body") && row.hasAttribute("item-index") && !row.matches(".blank-row, .vuetable-detail-row")) && section.tagName !== "TFOOT") return null;
  const columns = Array.from(row.children).filter(element => element.matches("th, td") && !element.classList.contains("vuetable-th-gutter") &&
    !(row === header && !cells.includes(element as HTMLElement) && element.classList.contains("vuetable-column-drag-fallback")) &&
    element.ownerDocument.defaultView!.getComputedStyle(element).display !== "none") as HTMLTableCellElement[];
  if (columns.length !== cells.length || columns.some(element => element.colSpan !== 1 || element.rowSpan !== 1 || element.classList.contains("vuetable-empty-result"))) return null;
  if (row !== header) {
    let distance = 1;
    for (let previous = row.previousElementSibling; previous; previous = previous.previousElementSibling, distance++) {
      if (Array.from(previous.children).some(element => element.matches("th, td") && ((element as HTMLTableCellElement).rowSpan === 0 || (element as HTMLTableCellElement).rowSpan > distance))) return null;
    }
  }
  const related = columns.indexOf(cell);
  const bounds = visibleBounds(cell);
  if (related < 0 || !bounds || point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
  const headerBounds = header.getBoundingClientRect();
  const headerCell = cells[related].getBoundingClientRect();
  if (point.x < headerCell.left || point.x > headerCell.right || point.x < headerBounds.left || point.x > headerBounds.right) return null;
  const oldIndex = cells.indexOf(item);
  const travel = point.x - source.pointerX;
  const displacement = source.left + travel - item.getBoundingClientRect().left;
  const sourceWidth = source.right - source.left;
  if (oldIndex < 0 || !Number.isFinite(displacement) || sourceWidth <= 0 || displacement === 0) return null;
  const direction = displacement > 0 ? 1 : -1;
  const leading = (direction > 0 ? source.right : source.left) + travel;
  let index = oldIndex;
  for (let neighbour = oldIndex + direction; neighbour >= source.firstIndex && neighbour <= source.lastIndex; neighbour += direction) {
    const bounds = cells[neighbour].getBoundingClientRect();
    const overlap = Math.min(sourceWidth, bounds.right - bounds.left) / 2;
    const threshold = direction > 0 ? bounds.left + overlap : bounds.right - overlap;
    if (direction > 0 ? leading < threshold : leading > threshold) break;
    index = neighbour;
  }
  if (index === oldIndex) return null;
  const boundary = cells[index].getBoundingClientRect();
  const envelope = [visibleBounds(header), ...Array.from(root.children).filter(element => element.matches(".vuetable-head-wrapper, .vuetable-body-wrapper")).map(element => visibleBounds(element as HTMLElement))].filter(bounds => bounds !== null);
  const top = Math.min(...envelope.map(bounds => bounds.top));
  const bottom = Math.max(...envelope.map(bounds => bounds.bottom));
  return envelope.length ? { index, left: direction > 0 ? boundary.right : boundary.left, width: 3, related, top, height: bottom - top } : null;
}

export function insertionCandidate (root: HTMLElement, cells: HTMLElement[], item: HTMLElement, axis: "row" | "column", point: Point, target: Element | null,
  source?: { top: number; bottom: number; pointerY: number }): Candidate | null {
  const bounds = root.getBoundingClientRect();
  if (!root.isConnected || !target || !root.contains(target) || target.closest("table") !== root.closest("table") ||
    point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
  const rectangles = cells.map(cell => cell.getBoundingClientRect());
  const horizontal = axis === "column";
  if (!horizontal) {
    const row = target.closest("tr") as HTMLElement | null;
    const bounds = visibleBounds(root);
    const rowBounds = row && visibleBounds(row);
    if (!source || !row || row.parentElement !== root || !cells.includes(row) || !bounds || !rowBounds ||
      point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom ||
      point.x < rowBounds.left || point.x > rowBounds.right || point.y < rowBounds.top || point.y > rowBounds.bottom) return null;
    const oldIndex = cells.indexOf(item);
    const travel = point.y - source.pointerY;
    const displacement = source.top + travel - item.getBoundingClientRect().top;
    const sourceHeight = source.bottom - source.top;
    if (oldIndex < 0 || !Number.isFinite(displacement) || sourceHeight <= 0 || displacement === 0) return null;
    const direction = displacement > 0 ? 1 : -1;
    const leading = (direction > 0 ? source.bottom : source.top) + travel;
    let index = oldIndex;
    for (let neighbour = oldIndex + direction; neighbour >= 0 && neighbour < cells.length; neighbour += direction) {
      const bounds = rectangles[neighbour];
      const overlap = Math.min(sourceHeight, bounds.bottom - bounds.top) / 2;
      const threshold = direction > 0 ? bounds.top + overlap : bounds.bottom - overlap;
      if (direction > 0 ? leading < threshold : leading > threshold) break;
      index = neighbour;
    }
    if (index === oldIndex) return null;
    let top = direction > 0 ? rectangles[index].bottom : rectangles[index].top;
    if (direction > 0) {
      for (let detail = cells[index].nextElementSibling; detail && !detail.hasAttribute("item-index") && !detail.classList.contains("blank-row"); detail = detail.nextElementSibling) {
        if (detail.tagName === "TR") top = Math.max(top, detail.getBoundingClientRect().bottom);
      }
    }
    return { index, left: bounds.left, top: Math.max(bounds.top, Math.min(top, bounds.bottom)), width: bounds.right - bounds.left, height: 3 };
  }
  const position = horizontal ? point.x : point.y;
  const related = rectangles.findIndex(rectangle => position >= (horizontal ? rectangle.left : rectangle.top) && position <= (horizontal ? rectangle.right : rectangle.bottom));
  if (horizontal && (related < 0 || !cells[related].contains(target))) return null;
  let boundary = rectangles.findIndex(rectangle => position < (horizontal ? rectangle.left + rectangle.right : rectangle.top + rectangle.bottom) / 2);
  if (boundary < 0) boundary = cells.length;
  const oldIndex = cells.indexOf(item);
  const index = boundary > oldIndex ? boundary - 1 : boundary;
  if (oldIndex < 0 || index === oldIndex) return null;
  const rectangle = rectangles[boundary < cells.length ? boundary : cells.length - 1];
  if (!rectangle) return null;
  return horizontal
    ? { index, left: boundary < cells.length ? rectangle.left : rectangle.right, top: bounds.top, width: 3, height: bounds.bottom - bounds.top }
    : { index, left: bounds.left, top: boundary < cells.length ? rectangle.top : rectangle.bottom, width: bounds.right - bounds.left, height: 3 };
}

export function trackInsertion (item: HTMLElement, candidateAt: (point: Point, target: Element | null) => Candidate | null, cancel: () => void,
  feedback?: { initialEvent?: Event; start?: (point?: Point) => void; move?: (point: Point) => void; candidate?: (allowed: boolean) => void; acceptDragover?: boolean; valid?: () => boolean }) {
  const ownerDocument = item.ownerDocument;
  const ownerWindow = ownerDocument.defaultView;
  const marker = ownerDocument.createElement("div");
  marker.className = "vuetable-dnd-insertion-marker";
  marker.setAttribute("aria-hidden", "true");
  marker.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;background:#2563eb;border-radius:2px;display:none";
  let active = false;
  let stopped = false;
  let released = false;
  let candidate: Candidate | null = null;
  const sourceClass = "vuetable-dnd-source";
  const hadClass = item.classList.contains(sourceClass);
  const outline = item.style.getPropertyValue("outline");
  const priority = item.style.getPropertyPriority("outline");
  const moves = ["mousemove", "pointermove", "touchmove", "dragover"];
  const releases = ["mouseup", "pointerup", "touchend", "drop"];
  const cancellations = ["touchcancel", "pointercancel"];
  const initiatingTouch = (feedback?.initialEvent as TouchEvent | undefined)?.touches?.[0];
  const initiatingPointer = feedback?.initialEvent?.type.startsWith("pointer") ? feedback.initialEvent as PointerEvent : null;
  const initialPoint = coordinates(feedback?.initialEvent);
  let latestPoint = initialPoint;

  function ownsEvent (event: Event) {
    if (initiatingPointer) {
      if (event.type.startsWith("pointer")) return (event as PointerEvent).pointerId === initiatingPointer.pointerId;
      return initiatingPointer.pointerType !== "touch" && ["dragover", "drop"].includes(event.type);
    }
    return !initiatingTouch || event.type.startsWith("touch");
  }

  function coordinates (event?: Event): Point | undefined {
    if (!event || !ownsEvent(event)) return;
    const touches = event as TouchEvent;
    const changed = releases.includes(event.type) || cancellations.includes(event.type);
    const coordinates = initiatingTouch
      ? Array.from(changed ? touches.changedTouches || [] : touches.touches || []).find(touch => touch.identifier === initiatingTouch.identifier)
      : touches.touches?.[0] || touches.changedTouches?.[0] || event as MouseEvent;
    if (!coordinates) return;
    const point = { x: coordinates.clientX, y: coordinates.clientY };
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
  }

  function validate () {
    if (stopped) return false;
    if (feedback?.valid?.() !== false) return true;
    cancel();
    return false;
  }

  function guardFilterDrop (event: Event, target: Element | null) {
    const row = target?.closest("tr.vuetable-filter-row");
    if (!row || row.parentElement !== item.parentElement?.parentElement || !["dragover", "drop"].includes(event.type) || !event.cancelable) return;
    event.preventDefault();
    const transfer = (event as DragEvent).dataTransfer;
    if (!candidate && event.type === "dragover" && transfer) transfer.dropEffect = "none";
  }

  function update (event: Event) {
    if (!ownsEvent(event) || initiatingTouch && !coordinates(event)) return;
    if (!validate()) return;
    const point = coordinates(event);
    if (point) latestPoint = point;
    if (!active) return;
    if (point) feedback?.move?.(point);
    if (stopped) return;
    const target = typeof ownerDocument.elementFromPoint === "function"
      ? point ? ownerDocument.elementFromPoint(point.x, point.y) : null
      : event.target instanceof Element ? event.target : null;
    candidate = point ? candidateAt(point, target) : null;
    if (candidate && feedback?.acceptDragover && event.type === "dragover" && event.cancelable) event.preventDefault();
    if (feedback?.acceptDragover) guardFilterDrop(event, target);
    feedback?.candidate?.(!!candidate);
    released = releases.includes(event.type);
    marker.style.display = candidate ? "block" : "none";
    if (candidate) {
      marker.style.left = `${candidate.left}px`;
      marker.style.top = `${candidate.top}px`;
      marker.style.width = `${candidate.width}px`;
      marker.style.height = `${candidate.height}px`;
    }
  }

  function keydown (event: KeyboardEvent) {
    if (event.key === "Escape") cancel();
  }

  function touchcancel (event: Event) {
    if (event.type === "pointercancel" && initiatingPointer?.pointerType !== "touch") return;
    if (ownsEvent(event) && (!initiatingTouch || coordinates(event))) cancel();
  }

  moves.concat(releases).forEach(name => ownerDocument.addEventListener(name, update, true));
  cancellations.forEach(name => ownerDocument.addEventListener(name, touchcancel, true));
  ownerDocument.addEventListener("keydown", keydown, true);
  ownerWindow?.addEventListener("blur", cancel);
  if (feedback?.valid) ownerWindow?.addEventListener("resize", validate);

  return {
    start () {
      if (!validate()) return;
      active = true;
      feedback?.start?.(initialPoint);
      if (latestPoint) feedback?.move?.(latestPoint);
      if (stopped) return;
      item.classList.add(sourceClass);
      item.style.setProperty("outline", "2px solid #2563eb");
      ownerDocument.body.appendChild(marker);
    },
    finish (event?: Event) {
      if (event && (!ownsEvent(event) || initiatingTouch && !coordinates(event))) return null;
      if (!validate()) return null;
      if (event && releases.includes(event.type)) update(event);
      return released ? candidate?.index ?? null : null;
    },
    stop () {
      stopped = true;
      moves.concat(releases).forEach(name => ownerDocument.removeEventListener(name, update, true));
      cancellations.forEach(name => ownerDocument.removeEventListener(name, touchcancel, true));
      ownerDocument.removeEventListener("keydown", keydown, true);
      ownerWindow?.removeEventListener("blur", cancel);
      if (feedback?.valid) ownerWindow?.removeEventListener("resize", validate);
      marker.remove();
      if (!hadClass) item.classList.remove(sourceClass);
      if (outline) item.style.setProperty("outline", outline, priority);
      else item.style.removeProperty("outline");
    }
  };
}
