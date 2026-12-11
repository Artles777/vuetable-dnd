import * as Vue from "vue-demi";

export function resolveHandleComponent (icon: unknown) {
  const definition = icon && typeof icon === "object" ? Vue.toRaw(icon) : icon;
  if (typeof definition === "function") return definition;
  if (!definition || typeof definition !== "object" || Array.isArray(definition) || "__v_isVNode" in definition) return null;
  const options = definition as Record<string, unknown>;
  return typeof options.render === "function" || typeof options.setup === "function" || typeof options.template === "string" ||
    options.extends || Array.isArray(options.mixins) || options.__vccOpts ? definition : null;
}

function iconAttributes (className: string) {
  return Vue.isVue2 ? { class: className, attrs: { "aria-hidden": "true" } } : { class: className, "aria-hidden": "true" };
}

export function mountHandleComponent (component: any, host: HTMLElement, table: any) {
  let mounting = true;
  let failed = false;
  let failure: unknown;
  const boundary = {
    setup () {
      Vue.onErrorCaptured((error: unknown) => {
        if (!mounting) return;
        if (!failed) failure = error;
        failed = true;
        return false;
      });
      return () => Vue.h(component, iconAttributes("column-drag-icon"));
    }
  };
  if (Vue.isVue2) {
    const instance = new Vue.Vue2({ parent: table, ...boundary });
    const dispose = () => { instance.$destroy(); instance.$el?.remove(); };
    try {
      instance.$mount();
      if (failed) throw failure;
      host.appendChild(instance.$el);
    } catch (error) {
      dispose();
      throw error;
    } finally {
      mounting = false;
    }
    return dispose;
  }
  const render = (Vue as unknown as { render: (node: any, container: Element) => void }).render;
  const node = Vue.h(boundary);
  const owner = table.$;
  if (owner?.appContext) node.appContext = { ...owner.appContext, provides: owner.provides };
  try {
    render(node, host);
    if (failed) throw failure;
  } catch (error) {
    render(null, host);
    throw error;
  } finally {
    mounting = false;
  }
  return () => render(null, host);
}

export function renderHandleIcon (css: Record<string, any>) {
  const component = resolveHandleComponent(css.handleIcon);
  const attributes = { "data-vuetable-handle-icon": "" };
  if (component) {
    const componentAttributes = { ...attributes, "data-vuetable-handle-component": "" };
    return Vue.h("span", Vue.isVue2 ? { attrs: componentAttributes } : componentAttributes, [Vue.h(component as any, iconAttributes("handle-icon"))]);
  }
  const icon = typeof css.handleIcon === "string" ? css.handleIcon : "";
  let html = "";
  if (typeof css.renderIcon === "function") html = css.renderIcon(["handle-icon", icon], "");
  else if (icon) html = `<i class="handle-icon ${icon.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"></i>`;
  return Vue.h("span", Vue.isVue2 ? { attrs: attributes, domProps: { innerHTML: html } } : { ...attributes, innerHTML: html });
}
