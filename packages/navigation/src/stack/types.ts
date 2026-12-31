import type {
    DefaultNavigatorOptions,
    Descriptor,
    NavigationHelpers,
    NavigationProp,
    ParamListBase,
    RouteProp,
    StackActionHelpers,
    StackNavigationState,
    StackRouterOptions,
} from "@react-navigation/core";
import type { ReactNode } from "react";
import type { HeaderOptions } from "../shared/types.js";

/** Data of the `transitionStart` and `transitionEnd` events. */
type StackTransitionData = {
    /** Whether the page is hiding (`true`) or showing (`false`). */
    closing: boolean;
};

/**
 * Events the stack navigator emits on top of React Navigation's core events. Each stack screen emits them from its
 * native page's signals, whether animation is enabled or disabled.
 *
 * A listener that the screen adds with `navigation.addListener` receives every event. Screen `listeners` receive only
 * those of a route in the navigation state, so they miss the closing events of a page that code pops, with `goBack()`,
 * `pop()`, `popToTop()`, `replace()` or `reset()`, and of every screen presented as a dialog.
 *
 * libadwaita does not report when a dialog's animation ends, so a screen presented as a dialog emits `transitionEnd`
 * right after `transitionStart`.
 */
type StackNavigationEventMap = {
    /** A page starts showing or hiding. */
    transitionStart: {
        /** Which direction the page moves in. */
        data: StackTransitionData;
    };
    /** A page finished showing or hiding. */
    transitionEnd: {
        /** Which direction the page moved in. */
        data: StackTransitionData;
    };
};

/** The page below the current one, as passed to a custom `header`. */
type StackHeaderBack = {
    /** Title of the page below. */
    title: string;
};

/** Per-screen options of the stack navigator. */
type StackNavigationOptions = HeaderOptions & {
    /** Renders a custom top bar instead of the default `AdwHeaderBar`, in the screen's navigation and route context. */
    header?: (props: StackHeaderProps) => ReactNode;
    /**
     * Whether the default header bar shows Adwaita's back button, or the close button of a screen presented as a dialog;
     * defaults to `true`.
     */
    headerBackVisible?: boolean;
    /**
     * Whether the user can pop this page with the back button, Escape, Alt+Left or a swipe, or close the dialog it is
     * presented as; defaults to `true`.
     */
    canPop?: boolean;
    /**
     * Whether pushing and popping this page animates; defaults to `"default"`. Replacing or resetting the stack switches
     * pages without a transition. A screen presented as a dialog always animates.
     */
    animation?: "default" | "none";
    /**
     * How the screen is presented over the one beneath it; defaults to `"card"`, a page of the navigation view.
     * `"modal"` presents it in an `AdwDialog` over the window, which pops the screen when the user closes it. The first
     * screen of a stack is always a page, and every screen above a modal one is a dialog too, since a page cannot cover
     * a dialog. Such a screen starts again in its initial state when it turns into a page because the modal one beneath
     * it was removed.
     *
     * The dialog opens at the natural size of the screen's content, which is small for a form or a list. Set its size
     * with `contentWidth` and `contentHeight`, or let it follow the content with `followsContentSize`.
     *
     * An open dialog stays over the window when the app focuses another tab or drawer screen, so pop it first.
     *
     * Guard a modal screen against closing with `usePreventRemove`. A `beforeRemove` listener runs once the dialog has
     * closed, so preventing the action there opens the screen again in its initial state.
     */
    presentation?: "card" | "modal";
    /**
     * Width of the dialog that presents the screen, in application pixels; defaults to the natural width of the screen's
     * content. The dialog still shrinks to fit a smaller window. Has no effect on a page. Since 2.15.
     */
    contentWidth?: number;
    /**
     * Height of the dialog that presents the screen, in application pixels; defaults to the natural height of the
     * screen's content. The dialog still shrinks to fit a smaller window. Has no effect on a page. Since 2.15.
     */
    contentHeight?: number;
    /**
     * Whether the dialog that presents the screen resizes with its content, for example when a form gains a row;
     * defaults to `false`, which keeps the size the dialog opened with. `true` makes the dialog ignore `contentWidth`
     * and `contentHeight`. Has no effect on a page. Since 2.15.
     */
    followsContentSize?: boolean;
};

/** Props of the stack navigator beyond the options every navigator shares. */
type StackNavigationConfig = {
    /** Whether pressing Escape pops the visible page or closes the visible modal screen; defaults to `true`. */
    popOnEscape?: boolean;
};

/** Navigation object of a stack screen. */
type StackNavigationProp<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = NavigationProp<
    ParamList,
    RouteName,
    NavigatorID,
    StackNavigationState<ParamList>,
    StackNavigationOptions,
    StackNavigationEventMap
> &
    StackActionHelpers<ParamList>;

/** Props a stack screen component receives. */
type StackScreenProps<
    ParamList extends ParamListBase,
    RouteName extends keyof ParamList = keyof ParamList,
    NavigatorID extends string | undefined = undefined,
> = {
    /** Navigation object of the screen. */
    navigation: StackNavigationProp<ParamList, RouteName, NavigatorID>;
    /** The route the screen renders. */
    route: RouteProp<ParamList, RouteName>;
};

/** Arguments of a custom stack `header` renderer. */
type StackHeaderProps = {
    /** The route whose header is rendered. */
    route: RouteProp<ParamListBase>;
    /** Navigation object of that route. */
    navigation: StackNavigationProp<ParamListBase>;
    /** Resolved options of that route. */
    options: StackNavigationOptions;
    /** The page below this one in the stack, if any. */
    back?: StackHeaderBack;
};

/** Navigation helpers of the stack navigator itself. */
type StackNavigationHelpers = NavigationHelpers<ParamListBase, StackNavigationEventMap> &
    StackActionHelpers<ParamListBase>;

/** Descriptor of one stack route. */
type StackDescriptor = Descriptor<StackNavigationOptions, StackNavigationProp<ParamListBase>, RouteProp<ParamListBase>>;
/** Descriptors of the stack routes, keyed by route key. */
type StackDescriptorMap = Record<string, StackDescriptor>;

/** Props of the stack `Navigator` component. */
type StackNavigatorProps = DefaultNavigatorOptions<
    ParamListBase,
    string | undefined,
    StackNavigationState<ParamListBase>,
    StackNavigationOptions,
    StackNavigationEventMap,
    StackNavigationProp<ParamListBase>
> &
    StackRouterOptions &
    StackNavigationConfig;

export type {
    StackDescriptor,
    StackDescriptorMap,
    StackHeaderBack,
    StackHeaderProps,
    StackNavigationConfig,
    StackNavigationEventMap,
    StackNavigationHelpers,
    StackNavigationOptions,
    StackNavigationProp,
    StackNavigatorProps,
    StackScreenProps,
    StackTransitionData,
};
