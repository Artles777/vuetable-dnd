# Contributing

Use Node.js 22 and npm. Install dependencies with `npm install`. To test against
a locally built core release rather than a registry release, first pack core,
then install that archive without saving its path:

```sh
npm install --no-save --package-lock=false /path/to/vuetable-next-1.3.0.tgz
npx vue-demi-switch 3
npm run build
npm test
npm run typecheck
npm run lint
npm run check:package
npm pack --dry-run
```

`/path/to/` above is a placeholder for your archive, not a required local layout.
Do not add sibling source aliases, local dependency paths, generated bundles,
archives or temporary notes to version control. Installing an archive can run
`vue-demi` postinstall before npm finishes replacing Vue; switch to Vue 3 before
running this repository's Vue 3/jsdom tests.

`npm run build` emits separate Vue 2 and Vue 3 ESM/CommonJS graphs, copies the
portable public declarations, then emits runtime-neutral pure helpers. The
script-only wrapper preserves its runtime props and render implementation and
imports the matching published `vuetable-next/vue2/table` or `/vue3/table` peer.
Keep ownership state separate per runtime. Keep Sortable lazy and optional.
Do not embed core table, Vue or Axios implementations in the addon.

Tests mount the installed packed core and the addon source. They cover row and
column dragging, loading and cancellation, errors, lifecycle, merged cells,
sorting, geometry, icon integration and seeded stress scenarios. Package tests
also check runtime ownership and bundle measurement accounting. Run a build
before tests because package-contract tests inspect emitted artifacts.

`npm run typecheck` checks the addon source plus ESM and CommonJS imports of all
three public entries. `npm run check:package` checks external core imports,
portable types, per-runtime ownership, shared pure helpers, row-only tree shaking
and lazy Sortable. Sourcemaps are generated for verification but not published.
`npm pack` runs the build and package checks automatically.

For integration, install freshly packed core and addon archives in independent
Vue 2.6 + composition API, Vue 2.7 and Vue 3 consumers. Check root and matching
explicit entries, ESM and CommonJS, no-Sortable imports, actual dragging and
row-only bundles. Browser and cross-version consumer checks are separate from
the local jsdom suite; do not report them passed without running them.
