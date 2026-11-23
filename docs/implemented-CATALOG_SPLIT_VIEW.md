# Exercise Catalog split view

The catalog and its editor used to share the page scroll: selecting an exercise
near the bottom meant scrolling back to the top to edit it. The catalog now has
two independently scrolling panels.

- **Catalog panel** (`catalog-list-panel`) scrolls the exercise list.
- **Editor panel** (`catalog-editor-panel`) stays visible and has its own
  scrollbar when its content is taller than the viewport.
- The Manager document itself is locked to the iframe height while the exercises
  view is active (`html/body.catalog-view`); the main app body is locked while
  its Manager overlay is open (`body.manager-open`). This removes the page/iframe
  scroll from the wheel chain, leaving only the list and editor panels.
- The selected row is scrolled into view inside the catalog panel after a
  selection or Prev/Next navigation.
- **Prev / Next** buttons in the editor follow the current filtered and sorted
  catalog order. Unsaved changes trigger a confirmation before moving away.
- No server, API or database changes.

Files: `manager.html`, `css/manager.css`, `js/managerExercises.js`,
`js/managerSections.js`, `js/main.js`, `css/styles.css`.
