---
title: "Animations"
description: "Animate native widget properties and GTK styles with React Spring."
---

# Animations

`@gtkx/animated` adapts [React Spring](https://www.react-spring.dev) to GTKX. Install the package with React Spring's core packages:

```bash
npm install @gtkx/animated @react-spring/core@^10 @react-spring/shared@^10
```

## Animated components

`animated(Component)` wraps a GTKX element so its mutable props accept values from React Spring. Create the wrapper at module scope, then pass it the values a hook returns:

```tsx
import { animated, useSpring } from "@gtkx/animated";
import { GtkLabel } from "@gtkx/jsx/gtk";

const AnimatedLabel = animated(GtkLabel);

export const FadeIn = () => {
    const styles = useSpring({ from: { opacity: 0 }, to: { opacity: 1 } });

    return <AnimatedLabel opacity={styles.opacity} label="Hello" />;
};
```

Wrap generated elements, non-widget objects such as `GtkAdjustment`, or your own components. There is no `animated.div`-style element map as in `@react-spring/web`; pass `animated` the element you import.

For writable GObject props, each frame updates the native object through its `ref` without re-rendering the component.

A custom component that forwards its `ref` to the native object receives the same updates for the props it passes on unchanged. Otherwise, and for props that are not GObject properties, such as `accessible*`, the wrapper re-renders the component with the current values on each frame, before GTK paints it.

## Animated styles

The [`style` prop](/guide/css#style-one-widget) accepts springs too. GTKX writes animated declarations into its style providers without re-rendering the component, and reloads the providers holding them once for all the updates of one frame. A spring can drive the whole object or one declaration:

<<< @/figures/guide/animations-deadline.tsx [src/deadline.tsx]

<figure class="result">
    <WindowClip name="guide-animations-deadline" :width="360" :height="160" alt="A window with the label Due today, whose color moves from the text color to red and back." />
    <figcaption>Recorded from <a href="#animated-styles">the sample</a> above while <code>isOverdue</code> turns on, then off.</figcaption>
</figure>

A provider reload invalidates styling across the display. Prefer a native property for effects it can express, or a CSS `transition` or `@keyframes` for a fixed state change. Use animated `style` for dynamic CSS values, and profile large trees with many animations. For custom drawing, call `queueDraw()` on a [`GtkDrawingArea`](/guide/cairo#draw-in-a-widget) as values change.

## Moving widgets

To animate position, use a container that exposes it. Inside a `GtkFixed`, the `transform` of a `GtkFixedLayoutChild` is a `Gsk.Transform`, and an interpolation builds one from the spring:

<<< @/figures/guide/animations-slide.tsx [src/slide.tsx]

<figure class="result">
    <WindowClip name="guide-animations-slide" :width="360" :height="160" alt="A window with a button labeled Slide that moves to the right and back." />
    <figcaption>Recorded from <a href="#moving-widgets">the sample</a> above while <code>isOpen</code> turns on, then off.</figcaption>
</figure>

Elsewhere, animate the margins, the size requests, a `Gtk.Paned`'s `position`, or a CSS `transform` through `style`, which changes the painted position without changing layout.

### Sliding children into new places

When a commit moves a child, the child appears at once in its new place. To slide it there, compare the place where GTK last painted it with the place where the next layout will put it, and spring a CSS `transform` from the difference to zero. A layout effect runs before GTK lays out the commit, so `computeBounds` still returns the painted position there, and the heights from `measure` add up to the new one:

<<< @/figures/guide/animations-reorder.tsx [src/task-list.tsx]

The sum is right for a vertical box whose children take their natural height, so don't set `vexpand` on them. A child that is new to the box, or that comes from another container, appears in place.

GTKX does not animate React's [`<ViewTransition>`](https://react.dev/reference/react/ViewTransition): an update inside one appears at once, and its `onEnter`, `onExit`, `onShare` and `onUpdate` handlers do not run.

## React Spring APIs

`@gtkx/animated` re-exports React Spring's platform-neutral APIs, so import hooks such as `useSpring` and `useTransition` from it rather than from `@react-spring/web`. DOM hooks such as [`useScroll`](https://www.react-spring.dev/docs/utilities/use-scroll) and [`useInView`](https://www.react-spring.dev/docs/utilities/use-in-view) have no GTK counterpart and are not exported.

Under GTKX, React Spring registers the springs of a hook with the hook's `api` after the layout effects of the commit have run. `api.start` called from a layout effect therefore does nothing for a spring that the same commit added. Call `api.start` from `useEffect` instead, or keep a `useSpringValue` and start it from the layout effect, as the task list above does.

## Reduced motion

GTK exposes two settings with different effects:

- `gtk-enable-animations` disables motion across the toolkit. When false, GTKX springs jump to their targets while still running their lifecycle callbacks, and a `loop` stops after its current pass. GTKX applies each change of this setting to React Spring's [`Globals.skipAnimation`](https://www.react-spring.dev/docs/advanced/globals), so an in-app preference can set `skipAnimation` itself; the next change of the setting overrides it.
- `gtk-interface-reduced-motion`, available in GTK 4.22 and later, asks applications to reduce motion. It also drives GTK's `prefers-reduced-motion` media query. Springs keep running; your component should choose an alternative, such as a fade instead of a slide.

`useReducedMotion()` returns `true` when either preference calls for less motion.

`@gtkx/testing` disables animations by default, so springs reach their targets on the first frame. Assert the result with `findBy*` or `waitFor`. Pass `areAnimationsEnabled: true` to `render` when the test needs to exercise motion.
