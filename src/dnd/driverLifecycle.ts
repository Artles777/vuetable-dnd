interface Driver { destroy: () => void; _onDrop?: () => void; el?: HTMLElement; nativeDraggable?: boolean; options?: { chosenClass?: string; ghostClass?: string; ignore?: string }; }

const sources = new WeakMap<Driver, {
  item: HTMLElement;
  attributes: Map<Element, string | null>;
  classes: [string, boolean][];
  properties: { draggable: string | null; willChange: string; priority: string };
  stylePrepared: boolean;
  chosen: boolean;
  stopPending: () => void;
  engineTargets: Set<Element>;
  enginePrepared: Set<Element>;
  edited: Set<Element>;
  observer: MutationObserver | null;
  recordEdits: (records: MutationRecord[], choosing?: boolean) => void;
}>();

export function captureDragSource (driver: Driver, item: HTMLElement, initialEvent?: Event) {
  releaseDragSource(driver);
  const releases = ["mouseup", "touchend", "pointerup", "touchcancel", "pointercancel", "drop", "dragend"];
  let pendingListenersAttached = true;
  let pendingDelayCancelled = false;
  let pendingDisableWrite = false;
  const released = (event: Event) => {
    if (event.type === "dragend" && event.target !== item) return;
    if (event.type === "pointercancel" && driver.nativeDraggable) {
      if ((initialEvent as PointerEvent | undefined)?.pointerType !== "touch") return;
      if (!source.chosen) {
        if (!pendingDelayCancelled) {
          source.recordEdits(source.observer?.takeRecords() || []);
          pendingDelayCancelled = true;
          pendingDisableWrite = true;
        }
        void Promise.resolve().then(() => {
          if (sources.get(driver) !== source || source.chosen || !pendingListenersAttached) return;
          source.recordEdits(source.observer?.takeRecords() || []);
          pendingDisableWrite = false;
          if ((event as PointerEvent).pointerId !== (initialEvent as PointerEvent | undefined)?.pointerId) return;
          source.stopPending();
          source.observer?.disconnect();
          const owner = driver.constructor as typeof driver.constructor & { dragged?: HTMLElement };
          try {
            if (owner.dragged === item) {
              const transform = item.style.getPropertyValue("transform");
              const priority = item.style.getPropertyPriority("transform");
              try { driver._onDrop?.(); } finally {
                if (transform) item.style.setProperty("transform", transform, priority);
                else item.style.removeProperty("transform");
              }
            }
          } finally { releaseDragSource(driver); }
        });
        return;
      }
      if ((event as PointerEvent).pointerId !== (initialEvent as PointerEvent | undefined)?.pointerId) return;
    }
    source.stopPending();
    source.recordEdits(source.observer?.takeRecords() || []);
    source.observer?.disconnect();
    void Promise.resolve().then(() => { if (sources.get(driver) === source && !source.chosen) releaseDragSource(driver); });
  };
  const style = item.ownerDocument.createElement("span").style;
  const recordEdits = (records: MutationRecord[], choosing = false) => records.forEach((record, index) => {
    const node = record.target as Element;
    if (node === source.item) {
      const next = records.slice(index + 1).find(candidate => candidate.target === node && candidate.attributeName === record.attributeName);
      const value = next ? next.oldValue : node.getAttribute(record.attributeName!);
      if (record.attributeName === "draggable") {
        if (pendingDisableWrite && value === "false") { pendingDisableWrite = false; return; }
        if (!choosing || next || value !== "true") source.properties.draggable = value;
      } else if (record.attributeName === "style") {
        style.cssText = record.oldValue || "";
        const previous = [style.getPropertyValue("will-change"), style.getPropertyPriority("will-change")];
        style.cssText = value || "";
        const willChange = (next ? style : item.style).getPropertyValue("will-change");
        const priority = (next ? style : item.style).getPropertyPriority("will-change");
        if (!source.stylePrepared && willChange === "all") { source.stylePrepared = true; return; }
        if (willChange !== previous[0] || priority !== previous[1]) source.properties = { ...source.properties, willChange, priority };
      }
      return;
    }
    if (record.attributeName !== "draggable" || !source.engineTargets.has(node)) return;
    if (!source.enginePrepared.has(node) && record.oldValue === source.attributes.get(node)) source.enginePrepared.add(node);
    else source.edited.add(node);
  });
  const source = {
    item,
    attributes: new Map([item, ...Array.from(item.querySelectorAll("*"))].map(node => [node, node.getAttribute("draggable")])),
    classes: [driver.options?.chosenClass || "sortable-chosen", driver.options?.ghostClass || "sortable-ghost"].map(name => [name, item.classList.contains(name)] as [string, boolean]),
    properties: { draggable: item.getAttribute("draggable"), willChange: item.style.getPropertyValue("will-change"), priority: item.style.getPropertyPriority("will-change") },
    stylePrepared: false,
    chosen: false,
    stopPending: () => {
      if (!pendingListenersAttached) return;
      pendingListenersAttached = false;
      releases.forEach(name => item.ownerDocument.removeEventListener(name, released, true));
    },
    engineTargets: new Set<Element>([item, ...Array.from(item.querySelectorAll(driver.options?.ignore || "a, img"))]),
    enginePrepared: new Set<Element>(),
    edited: new Set<Element>(),
    observer: null as MutationObserver | null,
    recordEdits
  };
  sources.set(driver, source);
  const Observer = item.ownerDocument.defaultView?.MutationObserver;
  if (Observer) {
    source.observer = new Observer(records => recordEdits(records));
    source.observer.observe(item, { attributes: true, attributeOldValue: true, attributeFilter: ["draggable", "style"], subtree: true });
  }
  releases.forEach(name => item.ownerDocument.addEventListener(name, released, true));
}

export function chooseDragSource (driver: Driver) {
  const source = sources.get(driver);
  if (!source) return;
  source.recordEdits(source.observer?.takeRecords() || [], true);
  source.chosen = true;
}

export function releaseDragSource (driver: Driver) {
  const source = sources.get(driver);
  sources.delete(driver);
  if (!source) return;
  source.stopPending();
  source.recordEdits(source.observer?.takeRecords() || []);
  source.observer?.disconnect();
  source.attributes.forEach((value, node) => {
    if (node === source.item || !source.engineTargets.has(node) || source.edited.has(node) || !source.item.contains(node) || node.getAttribute("draggable") !== "false") return;
    if (value === null) node.removeAttribute("draggable");
    else node.setAttribute("draggable", value);
  });
  const { draggable, willChange, priority } = source.properties;
  if (draggable === null) source.item.removeAttribute("draggable");
  else source.item.setAttribute("draggable", draggable);
  if (willChange) source.item.style.setProperty("will-change", willChange, priority);
  else source.item.style.removeProperty("will-change");
}

const beforeDestroy = "vuetable-dnd-before-destroy";
const destroying = Symbol.for("vuetable-next.dnd.destroying");

export function destroyDragDriver (driver: Driver | undefined, target: Document | undefined) {
  if (!driver || !target) return;
  const marked = driver as Driver & { [destroying]?: boolean };
  if (marked[destroying]) return;
  marked[destroying] = true;
  const root = driver.el;
  const source = sources.get(driver);
  source?.recordEdits(source.observer?.takeRecords() || []);
  source?.observer?.disconnect();
  const attributes = new Map(Array.from(root?.querySelectorAll("[draggable]") || []).map(node => [node, node.getAttribute("draggable")]));
  source?.attributes.forEach((value, node) => {
    const current = node.getAttribute("draggable");
    const engineOwned = source.engineTargets.has(node) && !source.edited.has(node) && current === "false";
    attributes.set(node, node === source.item ? source.properties.draggable : engineOwned ? value : current);
  });
  try {
    const EventConstructor = target.defaultView?.CustomEvent || CustomEvent;
    target.dispatchEvent(new EventConstructor(beforeDestroy, { detail: { driver } }));
    source?.item.removeEventListener("dragend", driver as unknown as EventListenerObject);
    driver.destroy();
  } finally {
    attributes.forEach((value, node) => {
      if (!root?.contains(node)) return;
      if (value === null) node.removeAttribute("draggable");
      else node.setAttribute("draggable", value);
    });
    if (source) {
      source.classes.forEach(([name, present]) => source.item.classList.toggle(name, present));
    }
    releaseDragSource(driver);
    delete marked[destroying];
  }
}

export function onDriverDestroy (target: Document, callback: (driver: Driver) => void) {
  const listener = (event: Event) => {
    const driver = (event as CustomEvent<{ driver?: Driver }>).detail?.driver;
    if (driver) callback(driver);
  };
  target.addEventListener(beforeDestroy, listener);
  return () => target.removeEventListener(beforeDestroy, listener);
}
