import { describe, expect, it, vi } from "vitest";
import { destroyDragDriver, onDriverDestroy } from "../src/dnd/driverLifecycle";

describe("DND04 internal document-scoped driver lifecycle", () => {
  it("guards the same driver across separate module instances without suppressing other drivers", async () => {
    vi.resetModules();
    const separate = await import("../src/dnd/driverLifecycle");
    expect(separate.destroyDragDriver).not.toBe(destroyDragDriver);
    const target = document.implementation.createHTMLDocument();
    const other = { destroy: vi.fn() };
    const driver = { destroy: vi.fn(() => { separate.destroyDragDriver(driver, target); }) };
    const broadcasts: unknown[] = [];
    const stop = onDriverDestroy(target, requested => {
      broadcasts.push(requested);
      separate.destroyDragDriver(requested, target);
      if (requested === driver) separate.destroyDragDriver(other, target);
    });
    try {
      destroyDragDriver(driver, target);
      expect(broadcasts).toEqual([driver, other]);
      expect(driver.destroy).toHaveBeenCalledTimes(1);
      expect(other.destroy).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("clears the per-driver marker even when actual teardown throws", () => {
    const target = document.implementation.createHTMLDocument();
    const failure = new Error("driver teardown failed");
    const driver = { destroy: vi.fn().mockImplementationOnce(() => { throw failure; }) };
    const requested = vi.fn();
    const stop = onDriverDestroy(target, requested);
    try {
      expect(() => destroyDragDriver(driver, target)).toThrow(failure);
      expect(() => destroyDragDriver(driver, target)).not.toThrow();
      expect(driver.destroy).toHaveBeenCalledTimes(2);
      expect(requested).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it("only notifies listeners in the owning document and allows explicit cleanup", () => {
    const target = document.implementation.createHTMLDocument();
    const local = vi.fn();
    const outside = vi.fn();
    const stopLocal = onDriverDestroy(target, local);
    const stopOutside = onDriverDestroy(document, outside);
    try {
      destroyDragDriver({ destroy: vi.fn() }, target);
      expect(local).toHaveBeenCalledTimes(1);
      expect(outside).not.toHaveBeenCalled();
      stopLocal();
      destroyDragDriver({ destroy: vi.fn() }, target);
      expect(local).toHaveBeenCalledTimes(1);
    } finally {
      stopLocal();
      stopOutside();
    }
  });
});
