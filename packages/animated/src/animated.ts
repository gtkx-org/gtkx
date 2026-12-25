import type { ElementType } from "react";
import type { AnimatedComponent } from "./types.js";
import { withAnimated } from "./with-animated.js";

/** Callable entrypoint that wraps a component with animated props. */
type Animated = <T extends Exclude<ElementType, string>>(component: T) => AnimatedComponent<T>;

/**
 * Wraps a component so its mutable props accept springs and interpolations. Construct-only props
 * keep their original types. Each frame writes animated GObject properties, a label's text children and `style`
 * to the native object through its `ref` without a React render; other animated props, or a component
 * that does not forward its `ref` or gives the element another value than its own, re-render with the current values.
 * GTK paints both in the frame that computes the values. The wrapper of a given component is created once and reused.
 *
 * A value written this way counts as rendered: it stays when React renders something else, and under
 * `future.v3ControlledRestore` the element returns to it after a change the user makes.
 *
 * A whole-number property, such as a margin, receives the animated value truncated toward zero, and every value is
 * clamped to the native property's range, so an opacity spring cannot exceed 1 and a margin cannot go negative; to
 * slide a widget by a margin, animate from a positive margin to zero. Springs nested in a plain object are read only in
 * `style`; arrays, such as text children, are read in any prop, and a spring inside any other object-valued prop is not
 * tracked.
 */
const animated: Animated = withAnimated;

export { animated, type Animated };
