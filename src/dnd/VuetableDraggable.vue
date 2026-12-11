<script lang="ts">
import { computed, defineComponent, getCurrentInstance, h, isVue2, onBeforeUnmount, onBeforeUpdate, ref } from "vue-demi";
import type { PropType } from "vue-demi";
import { Vuetable } from "vuetable-next/vue3/table";
import { useRowDrag } from "./useRowDrag";
import { useColumnDrag } from "./useColumnDrag";
import type { ColumnDragField, ColumnDragTable } from "./useColumnDrag";
import type { RowDragTable } from "./types";

const parentUpdates = new WeakMap<object, { subscribers: Set<() => void>; hook: () => void }>();

export default defineComponent({
  name: "VuetableDraggable",
  inheritAttrs: false,
  props: {
    ...(Vuetable.props as Record<string, any>),
    rows: { type: Array as PropType<Record<string, any>[]>, required: true },
    disabled: Boolean,
    loading: Boolean,
    canDrag: Function as PropType<(row: Record<string, any>, index: number) => boolean>,
    sortedRowDrag: { type: String as PropType<"block" | "manual-on-drop">, default: "block" },
    columnDrag: { type: Boolean, default: false },
    columnCanDrag: Function as PropType<(field: ColumnDragField, index: number) => boolean>
  },
  emits: ["update:rows", "reorder", "update:columnOrder", "column-reorder"],
  setup (props, { emit, expose }) {
    const owner = getCurrentInstance();
    const bindings = ref({ controlled: false, reorder: false });
    const reconcileBindings = () => {
      const inputs = (isVue2 ? (owner?.proxy as any)?.$options.propsData : owner?.vnode.props) || {};
      const controlled = ["sortOrder", "sort-order"].some(key => Object.prototype.hasOwnProperty.call(inputs, key) && inputs[key] !== undefined);
      const legacy = owner?.proxy as any;
      const onceListener = legacy?.$listeners?.["~reorder"];
      const listeners = isVue2 ? [legacy?.$listeners?.reorder, legacy?._events?.reorder?.length && onceListener] :
        [inputs.onReorder, !(owner as any)?.emitted?.onReorder && inputs.onReorderOnce];
      const reorder = listeners.some(listener => typeof listener === "function" || Array.isArray(listener) && listener.some(handler => typeof handler === "function"));
      if (bindings.value.controlled !== controlled || bindings.value.reorder !== reorder) bindings.value = { controlled, reorder };
    };
    reconcileBindings();
    onBeforeUpdate(reconcileBindings);
    if (!isVue2 && owner?.parent) {
      const parent = owner.parent;
      let bridge = parentUpdates.get(parent);
      if (!bridge) {
        const subscribers = new Set<() => void>();
        bridge = { subscribers, hook: () => subscribers.forEach(subscriber => subscriber()) };
        parentUpdates.set(parent, bridge);
        ((parent as any).u ||= []).push(bridge.hook);
      }
      const subscription = bridge;
      subscription.subscribers.add(reconcileBindings);
      onBeforeUnmount(() => {
        subscription.subscribers.delete(reconcileBindings);
        if (subscription.subscribers.size) return;
        const hooks = (parent as any).u as (() => void)[];
        const index = hooks.indexOf(subscription.hook);
        if (index >= 0) hooks.splice(index, 1);
        parentUpdates.delete(parent);
      });
    }
    if (isVue2) {
      const parent = owner?.proxy?.$parent as { $on: (event: string, handler: () => void) => void; $off: (event: string, handler: () => void) => void } | null | undefined;
      const hasBinding = () => {
        const inputs = (owner?.proxy as any)?.$options.propsData || {};
        return Object.prototype.hasOwnProperty.call(inputs, "sortOrder") || Object.prototype.hasOwnProperty.call(inputs, "sort-order");
      };
      let bound = hasBinding();
      const reconcileSortBinding = () => {
        reconcileBindings();
        const inputs = (owner?.proxy as any)?.$options.propsData;
        const nextBound = hasBinding();
        if (nextBound !== bound || inputs?.sortOrder !== undefined || inputs?.["sort-order"] !== undefined) owner?.proxy?.$forceUpdate();
        bound = nextBound;
      };
      parent?.$on("hook:updated", reconcileSortBinding);
      onBeforeUnmount(() => parent?.$off("hook:updated", reconcileSortBinding));
    }
    const table = ref<(RowDragTable & ColumnDragTable) | null>(null);
    const ownershipDiagnostic = new Error("Sorted row dragging requires an explicitly defined controlled sortOrder binding and a reorder listener. Accept event.rows and event.nextSortOrder together in that listener.");
    const ownershipError = computed(() => props.sortedRowDrag === "manual-on-drop" && table.value?.order?.length &&
      (!bindings.value.controlled || !bindings.value.reorder) ? ownershipDiagnostic : null);
    const controller = useRowDrag(table, {
      disabled: () => { reconcileBindings(); return props.disabled || !!ownershipError.value; },
      loading: () => props.loading,
      sortedRowDrag: () => props.sortedRowDrag,
      canDrag: (row, index) => !props.canDrag || props.canDrag(row, index),
      onReorder: event => {
        try { if (!event.nextSortOrder) emit("update:rows", event.rows); emit("reorder", event); }
        finally { reconcileBindings(); }
      }
    });
    const columnTable = computed(() => props.columnDrag ? table.value : null);
    const columns = useColumnDrag(columnTable, {
      disabled: () => props.disabled,
      loading: () => props.loading,
      canDrag: (field, index) => !props.columnCanDrag || props.columnCanDrag(field, index),
      onReorder: event => {
        emit("update:columnOrder", event.order);
        emit("column-reorder", event);
      }
    });
    const exposed = { table, ...controller, error: computed(() => ownershipError.value || controller.error.value), columns };
    if (!isVue2) expose(exposed);
    return exposed;
  },
  render () {
    const props = { ...this.$props, data: this.rows, apiMode: false, dataManager: null, loadOnStart: false };
    const inputs = isVue2 ? (this.$options as any).propsData : this.$.vnode.props;
    if (!Object.prototype.hasOwnProperty.call(inputs || {}, "sortOrder") && !Object.prototype.hasOwnProperty.call(inputs || {}, "sort-order")) {
      delete (props as Record<string, unknown>).sortOrder;
    } else if (inputs?.sortOrder === undefined && inputs?.["sort-order"] === undefined) {
      (props as Record<string, unknown>).sortOrder = undefined;
    }
    delete (props as Record<string, unknown>).rows;
    delete (props as Record<string, unknown>).disabled;
    delete (props as Record<string, unknown>).loading;
    delete (props as Record<string, unknown>).canDrag;
    delete (props as Record<string, unknown>).sortedRowDrag;
    delete (props as Record<string, unknown>).columnDrag;
    delete (props as Record<string, unknown>).columnCanDrag;
    if (isVue2) {
      const legacy = this as typeof this & { $listeners: Record<string, unknown>; $scopedSlots: Record<string, unknown> };
      return h(Vuetable, { ref: "table", props, attrs: this.$attrs, on: legacy.$listeners, scopedSlots: legacy.$scopedSlots }, this.$slots.default as any);
    }
    return h(Vuetable, { ...this.$attrs, ...props, ref: "table" }, this.$slots);
  }
});
</script>
