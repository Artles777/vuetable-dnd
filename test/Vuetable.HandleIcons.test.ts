import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, inject, nextTick, onMounted, onUnmounted, provide, ref, watchEffect } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import Vuetable from "vuetable-next/vue3/table";
import { useColumnDrag } from "../src/dnd/useColumnDrag";
import { useRowDrag } from "../src/dnd/useRowDrag";
import { hasMeaningfulHandleContent } from "../src/dnd/handleContent";
import { mountHandleComponent } from "../src/dnd/handleIcon";

vi.mock("sortablejs", () => ({ default: class {
  destroy () {}
} }));

enableAutoUnmount(afterEach);

function icon (name: string, mounted = vi.fn(), unmounted = vi.fn()) {
  return defineComponent({
    name,
    setup () {
      const state = inject<any>("icon-state");
      const table = inject<any>("vuetable", null);
      onMounted(mounted);
      onUnmounted(unmounted);
      return () => h("svg", { "data-icon": name, "data-state": state?.value, "data-table": !!table }, [h("path", { d: "M0 0h8" })]);
    }
  });
}

async function fixture (css: Record<string, any>, rowDrag = true, columnDrag = true) {
  const styles = ref(css);
  const disabled = ref(false);
  const table = ref<any>(null);
  const state = ref("first");
  const tableKey = ref(0);
  const tableProps = ref<Record<string, any>>({});
  let columns: ReturnType<typeof useColumnDrag>;
  let rows: ReturnType<typeof useRowDrag>;
  const wrapper = mount(defineComponent({
    setup () {
      provide("icon-state", state);
      columns = useColumnDrag(table, { disabled: () => !columnDrag || disabled.value });
      rows = useRowDrag(table, { onReorder: vi.fn(), disabled: () => !rowDrag || disabled.value });
      return () => h(Vuetable, { ref: table, key: tableKey.value, apiMode: false, unstyled: true, fields: ["__handle", "name", "id"], data: [{ id: 1, name: "Ada" }, { id: 2, name: "Grace" }], css: styles.value, ...tableProps.value });
    }
  }), { attachTo: document.body });
  await flushPromises();
  return { wrapper, styles, disabled, table, state, tableKey, tableProps, columns: columns!, rows: rows! };
}

describe("native handle icon components", () => {
  it.each(["setup", "render"])("ST4-ICON-02 cleans up an initial %s failure even with a throwing application error handler", async stage => {
    const state = ref(0);
    const effect = vi.fn();
    const unmounted = vi.fn();
    const failure = new Error(`icon ${stage} failed`);
    const owner = mount(defineComponent({ render: () => h("div") }), {
      global: { config: { errorHandler: error => { throw error; } } }
    });
    const host = document.createElement("span");
    const component = defineComponent({
      setup () {
        watchEffect(() => effect(state.value));
        onUnmounted(unmounted);
        if (stage === "setup") throw failure;
      },
      render () {
        if (stage === "render") throw failure;
        return h("svg");
      }
    });
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(() => mountHandleComponent(component, host, owner.vm)).toThrow(failure);
      await nextTick();
      expect(effect).toHaveBeenCalledTimes(1);
      expect(unmounted).toHaveBeenCalledTimes(1);
      expect(host.childNodes).toHaveLength(0);
      owner.unmount();
      state.value++;
      await nextTick();
      expect(effect).toHaveBeenCalledTimes(1);
      expect(unmounted).toHaveBeenCalledTimes(1);
    } finally {
      warnings.mockRestore();
    }
  });

  it.each([
    ["initial", "replacement"], ["initial", "unmount"],
    ["replacement", "replacement"], ["replacement", "unmount"]
  ])("ST4-ICON-02 stops column icon effects after %s failure through %s", async (stage, removal) => {
    const effect = vi.fn();
    const unmounted = vi.fn();
    const failure = new Error("column icon render failed");
    const broken = defineComponent({
      setup () {
        const state = inject<any>("icon-state");
        watchEffect(() => effect(state.value));
        onUnmounted(unmounted);
        return () => { throw failure; };
      }
    });
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const previousUnmounted = vi.fn();
      const current = await fixture({ columnDragIcon: stage === "initial" ? broken : icon("PreviousIcon", vi.fn(), previousUnmounted) }, false);
      if (stage === "replacement") {
        current.styles.value.columnDragIcon = broken;
        await flushPromises();
        expect(previousUnmounted).toHaveBeenCalledTimes(2);
      }
      expect(current.columns.error.value).toBe(failure);
      expect(effect).toHaveBeenCalledTimes(2);
      if (removal === "replacement") {
        current.styles.value.columnDragIcon = icon("RecoveredIcon");
        await flushPromises();
        expect(current.wrapper.findAll(".vuetable-column-drag-handle svg[data-icon=RecoveredIcon]")).toHaveLength(2);
        expect(current.columns.error.value).toBeNull();
      }
      current.wrapper.unmount();
      current.state.value = "after-unmount";
      await nextTick();
      expect(effect).toHaveBeenCalledTimes(2);
      expect(unmounted).toHaveBeenCalledTimes(2);
    } finally {
      warnings.mockRestore();
    }
  });

  it("renders native object and functional components ahead of the legacy HTML callback", async () => {
    const renderIcon = vi.fn(() => "legacy");
    const functional = (props: Record<string, unknown>) => h("svg", { ...props, "data-icon": "functional" });
    const current = await fixture({ handleIcon: icon("RowIcon"), columnDragIcon: functional, renderIcon });
    expect(current.wrapper.findAll(".vuetable-drag-handle svg[data-icon=RowIcon]")).toHaveLength(2);
    expect(current.wrapper.findAll(".vuetable-column-drag-handle svg[data-icon=functional]")).toHaveLength(2);
    expect(current.wrapper.findAll("svg.handle-icon[aria-hidden=true]")).toHaveLength(2);
    expect(current.wrapper.findAll("svg.column-drag-icon[aria-hidden=true]")).toHaveLength(2);
    expect(renderIcon).not.toHaveBeenCalled();
  });

  it("keeps row component ownership through A, B, class and empty updates while decorated", async () => {
    const mountedA = vi.fn();
    const unmountedA = vi.fn();
    const mountedB = vi.fn();
    const unmountedB = vi.fn();
    const current = await fixture({ handleIcon: icon("IconA", mountedA, unmountedA), columnDragIcon: "" });
    const host = current.wrapper.find(".vuetable-drag-handle [data-vuetable-handle-icon]").element;
    expect(mountedA).toHaveBeenCalledTimes(2);
    current.styles.value.handleIcon = icon("IconB", mountedB, unmountedB);
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-drag-handle svg[data-icon=IconB]")).toHaveLength(2);
    expect(current.wrapper.find(".vuetable-drag-handle [data-vuetable-handle-icon]").element).toBe(host);
    expect(unmountedA).toHaveBeenCalledTimes(2);
    current.styles.value.handleIcon = "replacement-class";
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-drag-handle i.replacement-class")).toHaveLength(2);
    expect(unmountedB).toHaveBeenCalledTimes(2);
    current.styles.value.handleIcon = "";
    await flushPromises();
    expect(current.wrapper.find(".vuetable-drag-handle").text()).toBe("⠿");
    expect(current.wrapper.findAll(".vuetable-drag-handle")).toHaveLength(2);
    current.disabled.value = true;
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-drag-handle")).toHaveLength(0);
    expect(current.wrapper.findAll("tbody svg, tbody i")).toHaveLength(0);
  });

  it("inherits reactive ancestor and actual table provides without duplicate mounts on refresh", async () => {
    const mounted = vi.fn();
    const unmounted = vi.fn();
    const current = await fixture({ handleIcon: icon("InjectedIcon", mounted, unmounted) });
    expect(current.wrapper.findAll("svg[data-state=first][data-table=true]")).toHaveLength(4);
    expect(mounted).toHaveBeenCalledTimes(4);
    current.state.value = "updated";
    await nextTick();
    expect(current.wrapper.findAll("svg[data-state=updated]")).toHaveLength(4);
    current.columns.refresh();
    current.rows.refresh();
    await flushPromises();
    expect(mounted).toHaveBeenCalledTimes(4);
    expect(unmounted).not.toHaveBeenCalled();
    current.disabled.value = true;
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-column-drag-handle:disabled svg")).toHaveLength(2);
    expect(unmounted).not.toHaveBeenCalled();
    current.tableKey.value++;
    await flushPromises();
    expect(unmounted).toHaveBeenCalledTimes(4);
    expect(mounted).toHaveBeenCalledTimes(8);
    current.wrapper.unmount();
    expect(unmounted).toHaveBeenCalledTimes(8);
  });

  it("disposes column components exactly once on replacement and removal", async () => {
    const unmountedA = vi.fn();
    const unmountedB = vi.fn();
    const current = await fixture({ handleIcon: "row", columnDragIcon: icon("ColumnA", vi.fn(), unmountedA) });
    current.styles.value.columnDragIcon = icon("ColumnB", vi.fn(), unmountedB);
    await flushPromises();
    expect(unmountedA).toHaveBeenCalledTimes(2);
    expect(current.wrapper.findAll(".vuetable-column-drag-handle svg[data-icon=ColumnB]")).toHaveLength(2);
    current.styles.value.columnDragIcon = "legacy";
    await flushPromises();
    expect(unmountedB).toHaveBeenCalledTimes(2);
    expect(current.wrapper.findAll(".vuetable-column-drag-handle i.legacy")).toHaveLength(2);
    current.styles.value.columnDragIcon = "";
    await flushPromises();
    expect(current.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
    current.wrapper.unmount();
    expect(unmountedA).toHaveBeenCalledTimes(2);
    expect(unmountedB).toHaveBeenCalledTimes(2);
  });

  it("retains empty component hosts so a native reactive icon can appear later", async () => {
    const conditional = defineComponent({
      setup () {
        const state = inject<any>("icon-state");
        return () => state.value === "visible" ? h("svg", { "data-icon": "conditional" }) : null;
      }
    });
    const current = await fixture({ handleIcon: conditional });
    expect(current.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
    expect(current.wrapper.findAll(".vuetable-column-drag-handle > [data-vuetable-handle-icon]")).toHaveLength(2);
    expect(current.wrapper.find(".vuetable-drag-handle").text()).toBe("⠿");
    current.state.value = "visible";
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-column-drag-handle svg[data-icon=conditional]")).toHaveLength(2);
    expect(current.wrapper.find(".vuetable-column-drag-handle").text()).toBe("");
    expect(current.wrapper.findAll(".vuetable-drag-handle svg[data-icon=conditional]")).toHaveLength(2);
    expect(current.wrapper.find(".vuetable-drag-handle").text()).toBe("");
    current.state.value = "hidden";
    await flushPromises();
    expect(current.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
    expect(current.wrapper.find(".vuetable-drag-handle").text()).toBe("⠿");
  });

  it("disposes replaced headers and stale handles without remounting surviving component identities", async () => {
    const mounted = vi.fn();
    const unmounted = vi.fn();
    const current = await fixture({ columnDragIcon: icon("ColumnIcon", mounted, unmounted) });
    expect(mounted).toHaveBeenCalledTimes(2);
    const firstButton = current.wrapper.find(".vuetable-column-drag-handle").element;
    firstButton.remove();
    current.columns.refresh();
    await flushPromises();
    expect(unmounted).toHaveBeenCalledTimes(1);
    expect(mounted).toHaveBeenCalledTimes(3);
    current.tableProps.value.tableHeight = "200px";
    await flushPromises();
    expect(unmounted).toHaveBeenCalledTimes(3);
    expect(mounted).toHaveBeenCalledTimes(5);
    expect(current.wrapper.findAll(".vuetable-head-wrapper .vuetable-column-drag-handle svg")).toHaveLength(2);
    current.wrapper.unmount();
    expect(unmounted).toHaveBeenCalledTimes(5);
  });

  it("preserves callback arguments and CSS receiver for legacy strings and empty icons", async () => {
    const receivers: unknown[] = [];
    const renderIcon = vi.fn(function (this: unknown, classes: string[], options: string) {
      receivers.push(this);
      return `<svg data-legacy="${classes.join(" ")}" data-options="${options}"></svg>`;
    });
    const current = await fixture({ handleIcon: "row-class", columnDragIcon: "column-class", renderIcon });
    expect(renderIcon).toHaveBeenCalledWith(["handle-icon", "row-class"], "");
    expect(renderIcon).toHaveBeenCalledWith(["column-drag-icon", "column-class"], "");
    expect(receivers.every(receiver => receiver === current.table.value.tableCss)).toBe(true);
    current.styles.value.handleIcon = "";
    current.styles.value.columnDragIcon = "";
    await flushPromises();
    expect(renderIcon).toHaveBeenCalledWith(["handle-icon", ""], "");
    expect(renderIcon).toHaveBeenCalledWith(["column-drag-icon"], "");
  });

  it.each([null, "", false, {}])("falls back to the row component only for undefined column icons, not %s", async columnDragIcon => {
    const current = await fixture({ handleIcon: icon("FallbackIcon"), columnDragIcon });
    expect(current.wrapper.findAll(".vuetable-column-drag-handle svg")).toHaveLength(0);
    expect(current.wrapper.find(".vuetable-column-drag-handle").text()).toBe("⠿");
    current.styles.value.columnDragIcon = undefined;
    await flushPromises();
    expect(current.wrapper.findAll(".vuetable-column-drag-handle svg[data-icon=FallbackIcon]")).toHaveLength(2);
  });

  it("does not infer raw SVG strings or VNodes as icon components or HTML", async () => {
    const current = await fixture({ handleIcon: '<svg data-raw="row"></svg>', columnDragIcon: '<svg data-raw="column"></svg>' });
    expect(current.wrapper.find("svg").exists()).toBe(false);
    current.styles.value = { handleIcon: h("svg"), columnDragIcon: h("svg") };
    await flushPromises();
    expect(current.wrapper.find("svg").exists()).toBe(false);
    expect(current.wrapper.find(".vuetable-drag-handle").text()).toBe("⠿");
  });

  it("looks through only library-marked hosts when detecting meaningful icon content", () => {
    const container = document.createElement("div");
    container.innerHTML = "<span data-vuetable-handle-icon><!-- empty --></span>";
    expect(hasMeaningfulHandleContent(container.childNodes)).toBe(false);
    container.innerHTML = "<span></span>";
    expect(hasMeaningfulHandleContent(container.childNodes)).toBe(true);
    container.innerHTML = "<span data-vuetable-handle-icon><svg></svg></span>";
    expect(hasMeaningfulHandleContent(container.childNodes)).toBe(true);
  });
});
