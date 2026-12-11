import { describe, expect, it, vi } from "vitest";
import { captureDragSource, chooseDragSource, destroyDragDriver, releaseDragSource } from "../src/dnd/driverLifecycle";

describe("DND03/04-R2 pending source listener balance", () => {
  it.each(["cancel", "released", "replaced", "pointerup", "engine replaced"])("DND04-R8 finalizes only its current pending source (%s)", async ending => {
    class PendingDriver {
      static dragged: HTMLElement | null = null;

      nativeDraggable = true;

      destroy = vi.fn();

      _onDrop = vi.fn(() => { PendingDriver.dragged = null; });
    }
    const root = document.createElement("div");
    const first = document.createElement("button");
    const second = document.createElement("button");
    root.append(first, second);
    document.body.appendChild(root);
    first.setAttribute("draggable", "true");
    first.style.setProperty("will-change", "opacity", "important");
    const driver = new PendingDriver();
    const other = new PendingDriver();
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const event = (type: string) => {
      const current = new Event(type, { bubbles: true });
      Object.defineProperties(current, { pointerType: { value: "touch" }, pointerId: { value: 1 } });
      return current;
    };
    const disableDelay = () => first.setAttribute("draggable", "false");
    try {
      captureDragSource(driver, first, event("pointerdown"));
      const listener = added.mock.calls.find(call => call[0] === "pointercancel" && call[2] === true)![1];
      first.style.willChange = "all";
      PendingDriver.dragged = first;
      document.addEventListener("pointercancel", disableDelay);
      first.dispatchEvent(event("pointercancel"));
      if (ending === "released") releaseDragSource(driver);
      if (ending === "pointerup") first.dispatchEvent(event("pointerup"));
      if (ending !== "cancel") {
        PendingDriver.dragged = second;
        captureDragSource(ending === "replaced" ? driver : other, second, event("pointerdown"));
        chooseDragSource(ending === "replaced" ? driver : other);
      }
      await Promise.resolve();
      expect(driver._onDrop).toHaveBeenCalledTimes(ending === "cancel" ? 1 : 0);
      expect(PendingDriver.dragged).toBe(ending === "cancel" ? null : second);
      expect([first.getAttribute("draggable"), first.style.willChange, first.style.getPropertyPriority("will-change")]).toEqual(["true", "opacity", "important"]);
      expect(removed.mock.calls.filter(call => call[0] === "pointercancel" && call[1] === listener && call[2] === true)).toHaveLength(1);
    } finally {
      releaseDragSource(driver);
      releaseDragSource(other);
      document.removeEventListener("pointercancel", disableDelay);
      root.remove();
      added.mockRestore();
      removed.mockRestore();
    }
  });

  it.each(["chosen release", "chosen destroy", "pending mouseup", "pending touchcancel"])("detaches each capture listener exactly once after %s", async finish => {
    const target = document.implementation.createHTMLDocument();
    const root = target.createElement("div");
    const item = target.createElement("button");
    root.appendChild(item);
    const driver = { el: root, destroy: vi.fn() };
    const added = vi.spyOn(target, "addEventListener");
    const removed = vi.spyOn(target, "removeEventListener");
    const releases = ["mouseup", "touchend", "pointerup", "touchcancel", "pointercancel", "drop"];
    try {
      captureDragSource(driver, item);
      if (finish.startsWith("chosen")) {
        chooseDragSource(driver);
        chooseDragSource(driver);
        if (finish === "chosen destroy") destroyDragDriver(driver, target);
        else releaseDragSource(driver);
      } else {
        target.dispatchEvent(new Event(finish === "pending mouseup" ? "mouseup" : "touchcancel"));
        await Promise.resolve();
      }
      releaseDragSource(driver);
      for (const name of releases) {
        const registered = added.mock.calls.filter(call => call[0] === name && call[2] === true);
        expect(registered, `${name} registered once`).toHaveLength(1);
        const listener = registered[0][1];
        expect(removed.mock.calls.filter(call => call[0] === name && call[1] === listener && call[2] === true), `${name} detached once`).toHaveLength(1);
      }
    } finally {
      releaseDragSource(driver);
      added.mockRestore();
      removed.mockRestore();
    }
  });
});
