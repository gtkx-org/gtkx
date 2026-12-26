---
title: "Adaptive Layouts"
description: "Change a window's layout with its width through breakpoints."
---

# Adaptive Layouts

When the user makes a window narrow, its layout may no longer fit. Move the view switcher to the bottom, or show the sidebar and the content one at a time. A breakpoint tells your component when the window crosses a size.

## Window breakpoints

The `breakpoints` prop of an Adwaita window or dialog takes `AdwBreakpoint` elements. Each calls `onApply` when it starts to apply and `onUnapply` when it stops, so a component can keep the result in state and render another layout. When the conditions of several hold, only the last of them applies, so put the narrowest last. This window moves its view switcher from the header bar to the bottom when it is narrow:

<<< @/figures/guide/native-state-breakpoint.tsx [src/components/main-window.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-native-state-breakpoint-light.png" width="360" height="294" loading="lazy" alt="A narrow window titled Music with a No Albums status page and, at the bottom, a view switcher with Albums selected beside Songs." />
    <img class="result-dark" src="/figures/guide-native-state-breakpoint-dark.png" width="360" height="294" loading="lazy" alt="A narrow window titled Music with a No Albums status page and, at the bottom, a view switcher with Albums selected beside Songs." />
    <figcaption>Captured from the sample above at its smallest size. A wider window shows the view switcher in the header bar.</figcaption>
</figure>

Both handlers need [`flushSync`](/reference/@gtkx/react/index/functions/flushSync). libadwaita calls them while it lays out a frame, and React would otherwise commit the state after that frame, so a window that opens narrow would show the wide layout first.

Give the window a `widthRequest` and a `heightRequest` that the narrow layout fits. libadwaita lets a window with breakpoints shrink below what its content needs.

## Part of a window

To follow the width of one part of the window, wrap that part in an [`AdwBreakpointBin`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.BreakpointBin.html). It takes the same `breakpoints` prop and needs a minimum size too.

## Sidebars

A navigator with a sidebar changes its own layout. The [split view navigator](/guide/split-view-navigator#collapsing-the-panes) takes the condition as a string, in `collapseCondition`. The [drawer navigator](/guide/navigation#drawer-navigator) takes `collapsed`, which you set from a window breakpoint as in the sample above.
