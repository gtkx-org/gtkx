import type { AdwHeaderBarProps } from "@gtkx/jsx/adw";
import type { ReactElement } from "react";

/**
 * Header options shared by every navigator. Header content renders in its screen's navigation and route context, so
 * `useNavigation`, `useRoute` and `useIsFocused` inside it read that screen, as they do in the screen's own content.
 */
type HeaderOptions = {
    /** Title of the screen, shown in the header bar; defaults to the route name. */
    title?: string;
    /** Whether to render a header bar above the screen; defaults to `true`. */
    headerShown?: boolean;
    /** Replaces the header bar title: a string becomes an `AdwWindowTitle`, an element is used as the title widget. */
    headerTitle?: string | ReactElement;
    /** Widgets packed at the start of the header bar. */
    headerStart?: AdwHeaderBarProps["start"];
    /** Widgets packed at the end of the header bar, in the reverse of the JSX order: the first one is the last there. */
    headerEnd?: AdwHeaderBarProps["end"];
};

export type { HeaderOptions };
