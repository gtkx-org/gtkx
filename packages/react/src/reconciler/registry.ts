import type { Config } from "@gtkx/config";
import type * as GObject from "@gtkx/gi/gobject";
import type { FutureTypes } from "@gtkx/runtime";
import type { ElementType, ReactElement } from "react";

/** The props of a host element or node, as React passes them through the reconciler. */
type Props = Record<string, unknown>;

/**
 * Per-child values a slot hook receives while placing or moving one child. Positions count only the children the same
 * behavior holds in the slot, so the children another behavior places there, such as a widget's popovers, are left
 * out.
 */
type PlaceInfo = {
    /** Name of the slot being filled: `children`, or the prop the child was nested under. */
    slot: string;
    /** Position of the child among the slot's children the same behavior holds. */
    index: number;
    /** Object of the preceding child the same behavior holds in the slot, or null when the child comes first. */
    sibling: GObject.Object | null;
    /** Objects of the slot's children the same behavior holds, with this child, in their current JSX order. */
    children: readonly GObject.Object[];
    /** Object adopted for this child by an earlier attach, or null before it has one. */
    adopted: GObject.Object | null;
    /** Props of the child element. */
    props: Props;
};

/** Per-child values a slot hook receives while removing one child. */
type DetachInfo = {
    /** Position the child held among the slot's children the same behavior holds. */
    index: number;
    /** Name of the slot the child is leaving. */
    slot: string;
    /** Object the container adopted for this child, or null when it adopted none. */
    adopted: GObject.Object | null;
    /** Props of the child element. */
    props: Props;
    /** Objects the same behavior keeps attached in this slot after the child leaves, in their JSX order. */
    remaining: readonly GObject.Object[];
    /** Whether the parent is being removed with the child, rather than the child leaving a parent that stays. */
    isParentRemoved: boolean;
};

/**
 * The props of an element as the hooks of its behaviors receive them. No prop but `children` holds an element there:
 * `create` receives the object built from the element, and any other element goes to `attach`. Under
 * `future.v3ExactPropTypes`, a prop has the type of the values other than elements that it takes, and one whose type
 * includes no object beside the element can hold any object. Without the flag, each prop has the type that `P` declares.
 *
 * @typeParam P The element's props, such as `GtkWindowProps`.
 */
type HookProps<P> = "v3ExactPropTypes" extends keyof FutureTypes
    ? {
          [K in keyof P]: K extends "children"
              ? P[K]
              : | Exclude<P[K], ReactElement>
                | ([Extract<P[K], ReactElement>] extends [never]
                      ? never
                      : [Extract<P[K], object>] extends [ReactElement]
                        ? GObject.Object
                        : never);
      }
    : P;

type ProjectElementConfig = NonNullable<NonNullable<Config["elements"]>["config"]>[string];

/**
 * Hooks that customize how elements of one GLib type are built, place their children, apply their props and act after
 * a commit.
 *
 * @typeParam T The GObject class the hooks receive, such as `Gtk.Window`.
 * @typeParam P The element's props, such as `GtkWindowProps`. It types the props `create`, `update` and `committed`
 * receive, and the prop names `update` returns and `constructOnly` lists. A prop that `P` does not declare still reads
 * as `unknown`.
 */
type ElementBehavior<T extends GObject.Object = GObject.Object, P extends object = Props> = {
    /**
     * Builds the GObject from its construct props, for types whose constructor does more than set properties. It
     * replaces the `create` that GTKX has for a built-in element, and the properties it does not list in
     * `constructOnly` are then set on the object it returns. A prop that `constructOnly` lists reaches it as the
     * object of the element passed to it, even when that prop is a read-only property. A prop that is no property at
     * all does so only when an `attach` hook claims the element.
     */
    create?: (props: HookProps<P & Props>) => GObject.Object;
    /**
     * Runs once for each object, before its first `update` and before the element's handlers are connected, for work
     * that depends on no prop, such as connecting a signal or adding an event controller. An object that the parent
     * creates or owns gets the call when an element first configures it, and none when another element configures it
     * later.
     *
     * The handlers of an event controller added here should reach the object through the controller's `getWidget()`.
     * While such a handler, or another function created in the same scope, refers to `object`, the object is never
     * freed.
     *
     * GTKX calls no hook to undo this work when React removes the element, and the last call of `update` comes only for
     * props that hold functions. A handler connected here to an object that outlives the element, such as a buffer that
     * two views share, therefore keeps running. Connect such a handler with `useSignal` in a component instead.
     */
    init?: (object: T) => void;
    /**
     * Places a child, claiming it by returning anything other than `undefined`. An element passed to a custom prop
     * comes here too, with the name of the prop as `info.slot`, and not to `update`. One that no hook claims throws.
     */
    attach?: (object: T, child: GObject.Object, info: PlaceInfo) => unknown;
    /**
     * Moves an already-attached child. Without it, a child inserted before the end is attached after the others, and
     * at the end of the commit the children from the first one out of order onwards are detached and re-attached in
     * order, once for the whole commit; the widget among them that held the focus takes it back.
     */
    reorder?: (object: T, child: GObject.Object, info: PlaceInfo) => unknown;
    /** Removes a child this behavior attached. */
    detach?: (object: T, child: GObject.Object, info: DetachInfo) => void;
    /** Returns the object the container adopts for a child, overriding whatever `attach` returned. */
    resolve?: (object: T, child: GObject.Object) => GObject.Object | null;
    /**
     * Applies changed props and returns the names it consumed, which are then not set as GObject properties.
     * A prop that no behavior consumes and that is not a property of the element throws, unless React renders nothing
     * for its value, as for `false` or an empty array. On a `GMenuItem`, a changed prop other than a
     * callback builds a new item, because the menu keeps a copy of the old one, so `update` receives the new item and
     * no previous props.
     *
     * After React removes an element for which a behavior consumed a prop that holds a function, `update` runs once
     * more, with `next` lacking every prop that holds one. Reset the function there, as for any prop that is no longer
     * passed: an object that keeps a function that refers to it is never freed.
     */
    update?: (
        object: T,
        prev: HookProps<P & Props>,
        next: HookProps<P & Props>,
    ) => Iterable<keyof P & string> | undefined;
    /**
     * Runs once per React commit for each element that the commit created or updated, or whose children it attached,
     * detached or moved, and receives the element's current props. Every call comes after the commit has written the
     * props and placed the children of all its elements, and before its layout effects run. A removed element gets no
     * call. To apply the changes of many elements at once, as GES's `Timeline.commit` does, record what changed in
     * `attach`, `detach` and `update`, and apply it in the first call that finds a change recorded.
     */
    committed?: (object: T, props: HookProps<P & Props>) => void;
    /**
     * Props the behavior can only apply while the element is being built, because the library exposes no
     * counterpart to whatever applied them. Changing one after it has been applied throws instead of
     * silently applying the new value on top of the old, except on a `GMenuItem`, where the change builds a new item.
     */
    constructOnly?: (keyof P & string)[];
};

/** A named export in a module, referenced as plain data (the module is never imported at runtime). */
type ModuleExport = NonNullable<ProjectElementConfig["component"]>;
type ElementPropsExport = NonNullable<ProjectElementConfig["props"]>;

/** How one GLib type is rendered. */
type ElementConfig<T extends GObject.Object = GObject.Object> = Omit<
    ProjectElementConfig,
    "props" | "controlledProps"
> & {
    /**
     * The type's props declaration. The renderer reads its `constructOnly` and `composition`; `module` and `export`
     * matter only in `elements.config` in `gtkx.config.ts`, where codegen reads them.
     */
    props?: Partial<ElementPropsExport> | undefined;
    /**
     * Behaviors bound to the type, inherited by its subtypes. A child is offered to the behaviors of the element's
     * own type first, then to those of its interfaces and ancestor classes; within one type, project behaviors come
     * before the built-in ones, each in registration order. The first behavior whose `attach` returns anything other
     * than `undefined` places it. Among GTKX's built-in slots for one prop, the slot declared for the child's most
     * specific type places it.
     */
    behaviors?: ElementBehavior<T>[];
};

/** Wraps the bare element of a type in the component that renders the type. */
type ComponentFactory = (Component: ElementType) => ElementType;

/** The component that `elements.config` in `gtkx.config.ts` sets for a type. */
type AppComponent = {
    component: ComponentFactory;
    /** Whether the elements of subtypes take the component as well. */
    isInherited: boolean;
};

const ELEMENTS: Record<string, ElementConfig> = {};
const APP_COMPONENTS: Record<string, AppComponent> = {};

const mergeBehaviors = (base: ElementConfig, added: ElementBehavior[], isPrepended: boolean): ElementBehavior[] => {
    const baseBehaviors = base.behaviors ?? [];

    return isPrepended ? [...added, ...baseBehaviors] : [...baseBehaviors, ...added];
};

const mergeConfigEntry = (base: ElementConfig, added: ElementConfig<never>, isPrepended = false): ElementConfig => {
    const { behaviors, isLazy, omittedProps, ...rest } = added;
    const entry: ElementConfig = { ...base, ...rest };

    if (behaviors !== undefined) {
        entry.behaviors = mergeBehaviors(base, behaviors as ElementBehavior[], isPrepended);
    }

    if (omittedProps !== undefined) {
        entry.omittedProps = [...(base.omittedProps ?? []), ...omittedProps];
    }

    if (isLazy === true) {
        entry.isLazy = true;
    }

    return entry;
};

/**
 * Merges maps of {@link ElementConfig} keyed by GLib type name into one, concatenating each type's
 * behaviors and omitted props in the order the maps are given (an earlier map's behaviors come first),
 * taking the last component and props seen, and marking a type lazy if any map does. Use it in the module that
 * `elements.behaviors` names to include the behaviors a component library exports beside the app's own.
 */
const mergeElementConfigs = (...maps: Record<string, ElementConfig<never>>[]): Record<string, ElementConfig> => {
    const merged: Record<string, ElementConfig> = {};

    for (const map of maps) {
        for (const [type, config] of Object.entries(map)) {
            merged[type] = mergeConfigEntry(merged[type] ?? {}, config);
        }
    }

    return merged;
};

const registerElements = (map: Record<string, ElementConfig<never>>, options: { isPrepended?: boolean } = {}): void => {
    for (const [type, config] of Object.entries(map)) {
        ELEMENTS[type] = mergeConfigEntry(ELEMENTS[type] ?? {}, config, options.isPrepended === true);
    }
};

/**
 * Identity helper that types the module named by `elements.behaviors` in `gtkx.config.ts`, or the map a
 * component library exports for apps to include there, enabling editor autocompletion and type checking. Key
 * each entry by GLib type name and write each behavior with {@link defineBehavior} so its hooks receive the
 * concrete GObject class.
 */
const defineElements = (elements: Record<string, ElementConfig<never>>): Record<string, ElementConfig<never>> =>
    elements;

/**
 * Types one behavior against the GObject class it applies to, so every hook's object parameter is
 * inferred rather than annotated by hand. Pass the class as the first type argument, and the element's props as the
 * second to type the props the hooks receive and the prop names they return.
 *
 * ```ts
 * defineElements({
 *     GtkFrame: { behaviors: [defineBehavior<Gtk.Frame>({ attach: (frame, child) => frame.setChild(child) })] },
 * });
 * ```
 */
const defineBehavior = <T extends GObject.Object, P extends object = Props>(
    hooks: ElementBehavior<T, P>,
): ElementBehavior<never> => hooks as ElementBehavior<never>;

const forTypes = (types: string[], config: ElementConfig<never>): Record<string, ElementConfig<never>> =>
    Object.fromEntries(types.map((type) => [type, config]));

export {
    APP_COMPONENTS,
    ELEMENTS,
    mergeElementConfigs,
    registerElements,
    defineElements,
    defineBehavior,
    forTypes,
    type Props,
    type HookProps,
    type PlaceInfo,
    type DetachInfo,
    type ElementBehavior,
    type AppComponent,
    type ComponentFactory,
    type ModuleExport,
    type ElementPropsExport,
    type ElementConfig,
};
