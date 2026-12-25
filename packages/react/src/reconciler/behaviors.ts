import type { Application } from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, TYPE_INVALID, typeIsA, typeName, typeParent } from "@gtkx/runtime";
import { constructFitted } from "@gtkx/runtime/internal";
import { isDeepEqual, pickBy } from "@gtkx/utils";
import { keepingFocus } from "./focus.js";
import { typeInfoFor } from "./metadata.js";
import type { DetachInfo, ElementBehavior, PlaceInfo, Props } from "./registry.js";
import { applyWrite } from "./signals.js";
import { hasSameText, TEXT_PROP, writeEditableText } from "./text.js";

type SlotPlaceInfo = PlaceInfo & {
    /** GLib type name of the child element, the page's own when a page element such as `<AdwViewStackPage>` holds it. */
    typeName: string;
};

type SlotMoveInfo = SlotPlaceInfo & {
    /** Position the child held, before the move, among the slot's children the same behavior holds. */
    previousIndex: number;
};

type SlotDetachInfo<C extends GObject.Object> = Omit<DetachInfo, "remaining"> & { remaining: readonly C[] };

type SlotHooks<P extends GObject.Object, C extends GObject.Object> = {
    accepts?: ((parent: P) => boolean) | undefined;
    attach: (parent: P, child: C, info: SlotPlaceInfo) => unknown;
    detach?: (parent: P, child: C, info: SlotDetachInfo<C>) => void;
    reorder?: (parent: P, child: C, info: SlotMoveInfo) => unknown;
    resolve?: (parent: P, child: C) => GObject.Object | null;
};

type ValueApply<P extends GObject.Object, V> = (object: P, value: V) => void;

type ListHooks<P extends GObject.Object, I> = {
    add: (parent: P, item: I) => void;
    remove?: (parent: P, item: I) => void;
    clear?: (parent: P) => void;
};

type KeyedListHooks<P extends GObject.Object, I> = {
    key: (item: I) => string;
    add: (parent: P, item: I) => void;
    update: (parent: P, item: I) => void;
    remove: (parent: P, item: I) => void;
};

type ChildSetter = GObject.Object & { setChild: (child: Gtk.Widget | null) => void };
type ContentSetter<C extends Gtk.Widget> = GObject.Object & { setContent: (content: C | null) => void };
type MatchingKey<P, F> = keyof P & string & { [K in keyof P]: P[K] extends F ? K : never }[keyof P];
type MethodKey<P, A> = MatchingKey<P, (argument: A) => unknown>;

type BoxLike = Gtk.Widget & {
    remove: (child: Gtk.Widget) => void;
    insertChildAfter: (child: Gtk.Widget, sibling: Gtk.Widget | null) => unknown;
};

type IndexedChildHost<C extends GObject.Object> = GObject.Object & {
    remove: (child: C) => void;
    insert: (child: C, position: number) => unknown;
};

/** Runs `move`, which takes `child` out of `parent` and inserts it again, and keeps the state GTK would drop. */
type KeepingState<P, C> = (parent: P, child: C, move: () => void) => void;

type RowHost = Gtk.Widget & { remove: (row: Gtk.Widget) => void };
type RowClass = typeof Gtk.ListBoxRow | typeof Gtk.FlowBoxChild;

type ChildClass<C extends GObject.Object> =
    | (abstract new (...args: never[]) => C)
    | { [Symbol.hasInstance]: (value: unknown) => value is C };

const childClassType = (cls: ChildClass<GObject.Object>): bigint =>
    typeof cls === "function" ? getClassType(cls) : TYPE_INVALID;

const isChildInstance = <C extends GObject.Object>(child: GObject.Object, cls: ChildClass<C>): child is C => {
    if (child instanceof cls) {
        return true;
    }

    const type = childClassType(cls);

    return type !== TYPE_INVALID && typeIsA(getInstanceType(child), type);
};

type SlotMatcher = {
    slotName: string;
    childClass: ChildClass<GObject.Object> | undefined;
    matches: (parent: GObject.Object, child: GObject.Object) => boolean;
};

const slotMatchers: WeakMap<ElementBehavior, SlotMatcher> = new WeakMap();
const valueProps: WeakMap<object, string> = new WeakMap();
const childTypeDepths: WeakMap<SlotMatcher, number> = new WeakMap();

const typeDepth = (type: bigint): number => {
    let depth = 0;

    for (let current = type; current !== TYPE_INVALID; current = typeParent(current)) {
        depth++;
    }

    return depth;
};

const childTypeDepth = (matcher: SlotMatcher): number =>
    childTypeDepths.getOrInsertComputed(matcher, () =>
        matcher.childClass === undefined ? 0 : typeDepth(childClassType(matcher.childClass)),
    );

const slotAccepting = (
    behavior: ElementBehavior,
    parent: GObject.Object,
    child: GObject.Object,
): string | undefined => {
    const matcher = slotMatchers.get(behavior);

    return matcher?.matches(parent, child) === true ? matcher.slotName : undefined;
};

const slotChildTypeNames = (behaviors: readonly ElementBehavior[], slotName: string): string[] => [
    ...new Set(
        behaviors.flatMap((behavior) => {
            const matcher = slotMatchers.get(behavior);

            return matcher?.slotName === slotName && matcher.childClass !== undefined
                ? (typeName(childClassType(matcher.childClass)) ?? [])
                : [];
        }),
    ),
];

const slotAcceptsType = (behavior: ElementBehavior, type: bigint): boolean => {
    const childClass = slotMatchers.get(behavior)?.childClass;

    if (childClass === undefined) {
        return true;
    }

    const classType = childClassType(childClass);

    return classType === TYPE_INVALID || typeIsA(type, classType);
};

const claimingSlot = (
    behaviors: readonly ElementBehavior[],
    slotName: string,
    parent: GObject.Object,
    child: GObject.Object,
): ElementBehavior | undefined => {
    let claiming: ElementBehavior | undefined;
    let claimingDepth = -1;

    for (const behavior of behaviors) {
        const matcher = slotMatchers.get(behavior);

        if (
            matcher?.slotName === slotName &&
            matcher.matches(parent, child) &&
            childTypeDepth(matcher) > claimingDepth
        ) {
            claiming = behavior;
            claimingDepth = childTypeDepth(matcher);
        }
    }

    return claiming;
};

const singleChildBehaviors: WeakSet<ElementBehavior> = new WeakSet();

const holdingOneChild = (behavior: ElementBehavior): ElementBehavior => {
    singleChildBehaviors.add(behavior);

    return behavior;
};

const holdsOneChild = (behavior: ElementBehavior): boolean => singleChildBehaviors.has(behavior);

const commitAttachingBehaviors: WeakSet<ElementBehavior> = new WeakSet();

/**
 * Marks `behavior` as attaching children that the parent's own disposal leaves in place, as `setParent` does. Such a
 * child placed in an element React has not committed is attached when React commits that element, so a render React
 * abandons leaves no child attached to its objects.
 */
const attachingOnCommit = (behavior: ElementBehavior): ElementBehavior => {
    commitAttachingBehaviors.add(behavior);

    return behavior;
};

const attachesOnCommit = (behavior: ElementBehavior): boolean => commitAttachingBehaviors.has(behavior);

const keepingBehaviors: WeakSet<ElementBehavior> = new WeakSet();

/** Marks `behavior` as placing children that its parent never gives back, so a boundary that hides one leaves it there. */
const keepingChildren = (behavior: ElementBehavior): ElementBehavior => {
    keepingBehaviors.add(behavior);

    return behavior;
};

const keepsChildren = (behavior: ElementBehavior): boolean => keepingBehaviors.has(behavior);

const appendingBehaviors: WeakSet<ElementBehavior> = new WeakSet();

/**
 * Marks `behavior` as adding every child at the same end of the parent, whatever its position. Its children are put in
 * order by removing and adding them one at a time, so a parent that shows one of them, and shows the next one it is
 * given once it has lost that one, goes on showing it.
 */
const appending = (behavior: ElementBehavior): ElementBehavior => {
    appendingBehaviors.add(behavior);

    return behavior;
};

const appendsChildren = (behavior: ElementBehavior): boolean => appendingBehaviors.has(behavior);

const replacedProps: WeakMap<object, readonly string[]> = new WeakMap();

/**
 * Marks `behavior` as placing a child where the widget otherwise shows `props`, as a button's child takes the place of
 * its `label`. The child shows while both are rendered, and the props return to their rendered value when it leaves.
 */
const replacing = <P extends GObject.Object>(
    props: readonly string[],
    behavior: ElementBehavior<P>,
): ElementBehavior<P> => {
    replacedProps.set(behavior, props);

    return behavior;
};

/** The props whose place a child of `behavior` takes. */
const replacedPropsFor = (behavior: ElementBehavior): readonly string[] => replacedProps.get(behavior) ?? [];

const slotNameFor = (behavior: ElementBehavior): string | undefined => slotMatchers.get(behavior)?.slotName;

const childMatcher =
    <C extends GObject.Object>(cls: ChildClass<C> | undefined): ((child: GObject.Object) => child is C) =>
    (child): child is C =>
        cls !== undefined && isChildInstance(child, cls);

const slotAttach =
    <P extends GObject.Object, C extends GObject.Object>(
        slotName: string,
        isMatch: (parent: GObject.Object, child: GObject.Object) => child is C,
        attach: SlotHooks<P, C>["attach"],
    ): NonNullable<ElementBehavior["attach"]> =>
    (object, child, info) => {
        if (info.slot !== slotName || !isMatch(object, child)) {
            return;
        }

        return attach(object as P, child, info as SlotPlaceInfo) ?? true;
    };

const slot = <P extends GObject.Object, C extends GObject.Object>(
    slotName: string,
    childClass: ChildClass<C> | undefined,
    hooks: SlotHooks<P, C>,
): ElementBehavior => {
    const isChild = childMatcher(childClass);
    const { accepts, attach, detach, reorder, resolve } = hooks;
    const matches = (parent: GObject.Object, child: GObject.Object): child is C =>
        isChild(child) && accepts?.(parent as P) !== false;
    const behavior: ElementBehavior = { attach: slotAttach(slotName, matches, attach) };
    slotMatchers.set(behavior, { slotName, childClass, matches });

    if (reorder !== undefined) {
        behavior.reorder = (object, child, info) => reorder(object as P, child as C, info as SlotMoveInfo) ?? true;
    }

    if (detach !== undefined) {
        behavior.detach = (object, child, info) => {
            detach(object as P, child as C, info as SlotDetachInfo<C>);
        };
    }

    if (resolve !== undefined) {
        behavior.resolve = (object, child) => resolve(object as P, child as C);
    }

    return behavior;
};

const value = <P extends GObject.Object, V>(
    prop: string,
    apply: ValueApply<P, V>,
    defaultValue?: V,
): ElementBehavior<P> => {
    const behavior: ElementBehavior<P> = {
        update: (object, prev, next) => {
            const nextValue = next[prop] === undefined ? defaultValue : next[prop];

            if (nextValue !== undefined && !Object.is(prev[prop], next[prop])) {
                applyWrite(prop, () => apply(object, nextValue as V));
            }

            return [prop];
        },
    };
    valueProps.set(behavior, prop);

    return behavior;
};

/** The prop that `behavior` applies when {@link value} made it, which names the only prop its `update` consumes. */
const valuePropFor = (behavior: ElementBehavior): string | undefined => valueProps.get(behavior);

const clearList = <P extends GObject.Object, I>(object: P, items: I[], hooks: ListHooks<P, I>): void => {
    if (hooks.clear !== undefined) {
        hooks.clear(object);

        return;
    }

    for (const item of items) {
        hooks.remove?.(object, item);
    }
};

const list = <P extends GObject.Object, I>(prop: string, hooks: ListHooks<P, I>): ElementBehavior<P> => {
    const behavior: ElementBehavior<P> = {
        update: (object, prev, next) => {
            const previous = (prev[prop] as I[] | null | undefined) ?? [];
            const current = (next[prop] as I[] | null | undefined) ?? [];

            if (!isDeepEqual(previous, current)) {
                clearList(object, previous, hooks);

                for (const item of current) {
                    hooks.add(object, item);
                }
            }

            return [prop];
        },
    };

    if (hooks.remove === undefined && hooks.clear === undefined) {
        behavior.constructOnly = [prop];
    }

    return behavior;
};

const sharedKeyPrefix = <I>(previous: I[], current: I[], key: (item: I) => string): number => {
    const mismatch = current.findIndex((item, index) => {
        const before = previous[index];

        return before === undefined || key(before) !== key(item);
    });

    return mismatch === -1 ? current.length : mismatch;
};

const keyedList = <P extends GObject.Object, I>(prop: string, hooks: KeyedListHooks<P, I>): ElementBehavior<P> => ({
    update: (object, prev, next) => {
        const previous = (prev[prop] as I[] | null | undefined) ?? [];
        const current = (next[prop] as I[] | null | undefined) ?? [];

        if (!isDeepEqual(previous, current)) {
            const kept = sharedKeyPrefix(previous, current, hooks.key);

            for (const item of previous.slice(kept)) {
                hooks.remove(object, item);
            }

            for (const [index, item] of current.entries()) {
                if (index >= kept) {
                    hooks.add(object, item);
                } else if (!isDeepEqual(previous[index], item)) {
                    hooks.update(object, item);
                }
            }
        }

        return [prop];
    },
});

const controlledText: ElementBehavior<Gtk.Editable> = value<Gtk.Editable, string>(TEXT_PROP, (editable, next) => {
    if (!hasSameText(editable, TEXT_PROP, next)) {
        writeEditableText(editable, next);
    }
});

const childSetterSlot = <P extends ChildSetter>(accepts?: (parent: P) => boolean): ElementBehavior<P> =>
    holdingOneChild(
        slot<P, Gtk.Widget>("children", Gtk.Widget, {
            accepts,
            attach: (parent, child) => {
                parent.setChild(child);
            },
            detach: (parent, _child, info) => {
                parent.setChild(info.remaining.at(-1) ?? null);
            },
        }),
    );

const contentSetterSlot = <P extends ContentSetter<C>, C extends Gtk.Widget = Gtk.Widget>(
    childClass: ChildClass<C>,
): ElementBehavior<P> =>
    holdingOneChild(
        slot<P, C>("children", childClass, {
            attach: (parent, child) => {
                parent.setContent(child);
            },
            detach: (parent, _child, info) => {
                parent.setContent(info.remaining.at(-1) ?? null);
            },
        }),
    );

const isChildOf = (parent: Gtk.Widget, object: GObject.Object | null | undefined): object is Gtk.Widget =>
    object instanceof Gtk.Widget && object.getParent() === parent;

/**
 * Moves `child`, the first child of `parent`, after `sibling` by moving the widgets up to `sibling` before it.
 *
 * TODO: GTK 4.22 tells a model from `observeChildren()` that a first child it moves was added, so the model counts one
 * child too many. Remove once a GTK release reports the move and GTKX requires it.
 * https://github.com/GNOME/gtk/blob/4.22.5/gtk/gtkwidget.c#L6327
 * https://github.com/gtkx-org/gtkx/issues/3035
 */
const moveFirstChildAfter = (parent: Gtk.Widget, child: Gtk.Widget, sibling: Gtk.Widget): void => {
    for (
        let next = child.getNextSibling();
        next !== null && child.getPrevSibling() !== sibling;
        next = child.getNextSibling()
    ) {
        next.insertBefore(parent, child);
    }
};

/**
 * Places `child` among the children of `parent` after the sibling React gives it, or before the next one when it has
 * none. A child that `parent` holds already stays in it, so it keeps its window, its GL context and its gestures.
 */
const insertInOrder = (parent: Gtk.Widget, child: Gtk.Widget, info: PlaceInfo): void => {
    const sibling = isChildOf(parent, info.sibling) ? info.sibling : null;

    if (parent.getFirstChild() === child) {
        if (sibling !== null) {
            moveFirstChildAfter(parent, child, sibling);
        }

        return;
    }

    if (sibling !== null) {
        child.insertAfter(parent, sibling);

        return;
    }

    const successor = info.children.slice(info.index + 1).find((next) => isChildOf(parent, next));
    child.insertBefore(parent, successor ?? null);
};

const boxSlot = <P extends BoxLike>(): ElementBehavior<P> =>
    slot<P, Gtk.Widget>("children", Gtk.Widget, {
        attach: (box, child, info) => box.insertChildAfter(child, info.sibling as Gtk.Widget | null),
        detach: (box, child) => {
            box.remove(child);
        },
        reorder: insertInOrder,
    });

const callMethod = <P extends GObject.Object, A>(parent: P, method: MethodKey<P, A>, argument: A): unknown =>
    (parent[method] as (argument: A) => unknown)(argument);

const methodHooks = <P extends GObject.Object, C extends GObject.Object>(
    add: MethodKey<P, C>,
    remove: MethodKey<P, C>,
): SlotHooks<P, C> => ({
    attach: (parent, child) => callMethod(parent, add, child),
    detach: (parent, child) => {
        callMethod(parent, remove, child);
    },
});

const methodSlot = <P extends GObject.Object, C extends GObject.Object>(
    slotName: string,
    childClass: ChildClass<C> | undefined,
    add: MethodKey<P, C>,
    remove: MethodKey<P, C>,
): ElementBehavior => appending(slot<P, C>(slotName, childClass, methodHooks(add, remove)));

/** A slot of a parent that keeps its children in no order, so adding or moving a child leaves the others as they are. */
const unorderedSlot = <P extends GObject.Object, C extends GObject.Object>(
    slotName: string,
    childClass: ChildClass<C>,
    add: MethodKey<P, C>,
    remove: MethodKey<P, C>,
): ElementBehavior => slot<P, C>(slotName, childClass, { ...methodHooks<P, C>(add, remove), reorder: () => undefined });

const setterSlot = <P extends GObject.Object, C extends GObject.Object>(
    slotName: string,
    childClass: ChildClass<C> | undefined,
    setter: MethodKey<P, C | null>,
): ElementBehavior =>
    holdingOneChild(
        slot<P, C>(slotName, childClass, {
            attach: (parent, child) => {
                callMethod<P, C | null>(parent, setter, child);
            },
            detach: (parent, _child, info) => {
                callMethod<P, C | null>(parent, setter, info.remaining.at(-1) ?? null);
            },
        }),
    );

const indexedSlot = <P extends IndexedChildHost<C>, C extends GObject.Object>(
    slotName: string,
    childClass: ChildClass<C> | undefined,
    keepingState: KeepingState<P, C>,
): ElementBehavior<P> =>
    slot<P, C>(slotName, childClass, {
        attach: (parent, child, info) => {
            parent.insert(child, info.index);
        },
        detach: (parent, child) => {
            parent.remove(child);
        },
        reorder: (parent, child, info) => {
            keepingState(parent, child, () => {
                parent.remove(child);
                parent.insert(child, info.index);
            });
        },
    });

const rowHooks = <P extends RowHost>(
    rowClass: RowClass,
    add: (parent: P, row: Gtk.Widget, index: number) => unknown,
): SlotHooks<P, Gtk.Widget> => ({
    attach: (parent, child, info) => {
        add(parent, (info.adopted as Gtk.Widget | null) ?? child, info.index);

        return child.getAncestor(rowClass);
    },
    detach: (parent, _child, info) => {
        parent.remove(info.adopted as Gtk.Widget);
    },
});

const rowSlot = <P extends RowHost & IndexedChildHost<Gtk.Widget>, R extends Gtk.Widget>(
    rowClass: RowClass,
    keepingState: KeepingState<P, R>,
): ElementBehavior<P> =>
    slot<P, Gtk.Widget>("children", Gtk.Widget, {
        ...rowHooks<P>(rowClass, (parent, row, index) => parent.insert(row, index)),
        reorder: (parent, _child, info) => {
            const row = info.adopted as R;
            keepingFocus([row], () => {
                keepingState(parent, row, () => {
                    parent.remove(row);
                    parent.insert(row, info.index);
                });
            });

            return row;
        },
    });

const applicationCreator = <P extends Application, C extends Props>(base: new (props: C) => P): ElementBehavior<P> => ({
    create: (props) => {
        const info = typeInfoFor(typeName(getClassType(base)) ?? "");

        return constructFitted(base, pickBy(props, (_value, name) => info.construct.has(name)) as C);
    },
});

export {
    appending,
    appendsChildren,
    replacedPropsFor,
    replacing,
    applicationCreator,
    childMatcher,
    claimingSlot,
    slot,
    value,
    list,
    keyedList,
    controlledText,
    childSetterSlot,
    contentSetterSlot,
    boxSlot,
    insertInOrder,
    methodSlot,
    unorderedSlot,
    setterSlot,
    indexedSlot,
    rowHooks,
    rowSlot,
    slotAccepting,
    slotAcceptsType,
    slotChildTypeNames,
    slotNameFor,
    valuePropFor,
    holdingOneChild,
    holdsOneChild,
    keepingChildren,
    keepsChildren,
    attachingOnCommit,
    attachesOnCommit,
    type SlotMoveInfo,
    type SlotPlaceInfo,
};
