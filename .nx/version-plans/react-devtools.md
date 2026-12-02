---
__default__: minor
---

`gtkx dev --devtools` connects the app to the standalone React DevTools (`npx react-devtools`), which shows its component tree with props, hooks and state and records renders in the Profiler. Hovering a component outlines the widgets it renders, or the nearest widgets below it when its top element is not a widget, as for `AdwApplication` or `GtkStackPage`. The button for selecting an element picks a widget in the app and selects its component without the click reaching the app. Either side can start first, the connection lasts through Fast Refresh and app restarts, and `REACT_DEVTOOLS_PORT` selects another port. Sessions without the flag and production builds do not include DevTools support.
