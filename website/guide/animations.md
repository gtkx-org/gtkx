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

Each frame writes the native property without rendering the component again, if the component forwards its `ref`.

## Animated styles

The [`style` prop](/guide/css#style-one-widget) accepts springs too. A spring can drive the whole object or one declaration:

<<< @/figures/guide/animations-deadline.tsx [src/deadline.tsx]

<figure class="result">
    <WindowClip name="guide-animations-deadline" :width="360" :height="160" alt="A window with the label Due today, whose color moves from the text color to red and back." />
    <figcaption>Recorded from <a href="#animated-styles">the sample</a> above while <code>isOverdue</code> turns on, then off.</figcaption>
</figure>

Prefer a native property for effects it can express, or a CSS `transition` or `@keyframes` for a fixed state change: each change of an animated `style` makes GTK style the whole display again.

## Moving widgets

To animate position, use a container that exposes it. Inside a `GtkFixed`, the `transform` of a `GtkFixedLayoutChild` is a `Gsk.Transform`, and an interpolation builds one from the spring:

<<< @/figures/guide/animations-slide.tsx [src/slide.tsx]

<figure class="result">
    <WindowClip name="guide-animations-slide" :width="360" :height="160" alt="A window with a button labeled Slide that moves to the right and back." />
    <figcaption>Recorded from <a href="#moving-widgets">the sample</a> above while <code>isOpen</code> turns on, then off.</figcaption>
</figure>

Elsewhere, animate the margins, the size requests, a `Gtk.Paned`'s `position`, or a CSS `transform` through `style`, which changes the painted position without changing layout.

### Sliding children into new places

When a commit moves a child, the child appears at once in its new place. To slide it there, compare the place where GTK last painted it with the place where the next layout will put it, and spring a CSS `transform` from the difference to zero. A layout effect runs before GTK lays out the commit, so `computeBounds` still returns the painted position:

<<< @/figures/guide/animations-reorder.tsx [src/task-list.tsx]

The sample adds up the natural heights of the rows to find their new places, so don't set `vexpand` on them. The rows use `useSpringValue` because [the `api` of a hook such as `useSpring` is not ready](/guide/troubleshooting#a-spring-started-from-a-layout-effect-does-not-move) in a layout effect.

GTKX does not animate React's [`<ViewTransition>`](https://react.dev/reference/react/ViewTransition): an update inside one appears at once.

## React Spring APIs

`@gtkx/animated` re-exports React Spring's platform-neutral APIs, so import hooks such as `useSpring` and `useTransition` from it rather than from `@react-spring/web`. DOM hooks such as [`useScroll`](https://www.react-spring.dev/docs/utilities/use-scroll) and [`useInView`](https://www.react-spring.dev/docs/utilities/use-in-view) have no GTK counterpart and are not exported.

## Reduced motion

With animations turned off, springs jump to their targets. When the user asks for reduced motion, springs keep running: choose an alternative with [`useReducedMotion()`](/reference/@gtkx/animated/functions/useReducedMotion), such as a fade instead of a slide.

[`@gtkx/testing`](/guide/testing) turns animations off unless a test passes [`areAnimationsEnabled`](/reference/@gtkx/testing/type-aliases/RenderOptions#areanimationsenabled).
