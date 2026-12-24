# Changelog

## 1.0.1 — 2026-12-24

- Fix row and column drop geometry and preview clipping when the document or a
  nested container scrolls during a drag.
- Avoid render loops when controller readiness is displayed alongside inline
  table options, and batch idle row updates without weakening stale-drag guards.
- Preserve Vue-owned DOM nodes, row and column keyboard focus, and delayed
  controlled reorder acceptance during table updates.
- Support Vue-rendered SVG attributes in column previews and preserve column
  positions when cells use `visibility: hidden`.
- Restore column handles after reactive header-title updates, avoid calling
  eligibility predicates with removed field definitions, and clear recovered
  reorder callback errors.
- Correct controlled-sort documentation and extend regression coverage without
  changing public exports, peer dependencies or Vue 2/3 controller APIs.

## 1.0.0 — 2026-12-11

- Extract the existing row and column drag controllers and `VuetableDraggable`
  wrapper from `vuetable-next` into a separate optional addon.
- Preserve controller behavior, lazy optional Sortable loading and private
  per-runtime ownership for Vue 2.6, Vue 2.7 and Vue 3.
- Add root and explicit Vue runtime ESM/CommonJS entries, legacy physical shims
  and portable declarations referencing the published core peer.
- Include standalone build checks and migrated DnD and icon integration suites.

Initial release of the optional drag-and-drop addon.
