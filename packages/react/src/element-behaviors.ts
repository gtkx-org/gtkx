import {
    BUILTIN_ELEMENTS,
    CONTENT_SETTER_TYPES,
    MENU_ITEM_ATTRIBUTES,
    SINGLE_CHILD_TYPES,
} from "@gtkx/config/elements";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, getInstanceType, onceSignal, type SignalHandlerId, typeFromName, typeIsA } from "@gtkx/runtime";
import {
    findNativeSignalHandler,
    getHandle,
    isDerivedType,
    keepWrapper,
    resolveFunction,
    t,
} from "@gtkx/runtime/internal";
import { createLogger, isPlainObject, type Logger, remove } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type {
    ActionAccel,
    ActionGroupsByPrefix,
    AlertDialogResponse,
    AboutDialogLink,
    AboutDialogSection,
    AboutDialogLegalSection,
    AboutDialogOtherApp,
    CreditSection,
    DragSourceIcon,
    DropTargetSetup,
    LevelBarOffset,
    MainOption,
    OverlayChildPosition,
    OverlaySize,
    ScaleMark,
} from "./prop-types.js";
import { customChildId } from "./components/menu.js";
import { placeLayoutManager } from "./reconciler/apply-props.js";
import {
    appending,
    applicationCreator,
    attachingOnCommit,
    boxSlot,
    childMatcher,
    childSetterSlot,
    contentSetterSlot,
    controlledText,
    holdingOneChild,
    indexedSlot,
    insertInOrder,
    keepingChildren,
    keyedList,
    list,
    methodSlot,
    orderingOnce,
    refusingChildren,
    replacing,
    rowHooks,
    rowSlot,
    setterSlot,
    type SlotPlaceInfo,
    slot,
    unorderedSlot,
    value,
} from "./reconciler/behaviors.js";
import { focusWithin, keepingFocus, watchHiddenFocus } from "./reconciler/focus.js";
import { markAttributes, markCategory } from "./reconciler/mark-attributes.js";
import {
    didQueueRefill,
    emptyMenus,
    findMenuHost,
    getMenus,
    insertMenuEntry,
    itemRange,
    keepingPlaces,
    linkedMenuModels,
    MENU_LINKS,
    queueRefill,
    removeMenuEntry,
} from "./reconciler/menu-places.js";
import { typeInfoFor } from "./reconciler/metadata.js";
import {
    recordWhileHidden,
    revealedVisibility,
    screenWait,
    setActivityHidden,
    takeActivityHidden,
} from "./reconciler/on-screen.js";
import { reportUnsupportedPlacement } from "./reconciler/placement.js";
import {
    type ElementBehavior,
    type ElementConfig,
    type PlaceInfo,
    type Props,
    forTypes,
    registerElements,
} from "./reconciler/registry.js";
import { addNavigationPage, removeNavigationPage } from "./reconciler/removed-pages.js";
import { rowHeader } from "./reconciler/row-headers.js";
import { applyMutation, applyWrite, isApplyingWrite } from "./reconciler/signals.js";
import { type PreferencesHost, recordSubpages, reorderSubpages } from "./reconciler/subpages.js";
import { charLength } from "./reconciler/text-diff.js";
import { placeTableTags, queueTableTag, removeTableTag } from "./reconciler/text-tags.js";
import { afterLayout } from "./utils/after-layout.js";
import { formerIndices, getCarouselPages, shownPages } from "./utils/carousel.js";
import { describeElement, getTypeName, warnDismissal, watchDismissal } from "./utils/dismissal.js";
import { removeFlowBoxChild, unsettleCursor, watchFlowBoxCursor } from "./utils/flow-box-cursor.js";
import { applyStoreEdits, editedItems } from "./utils/store-items.js";
import { watchTabPageOrigins } from "./utils/tab-page-origins.js";
import { OVERLAY_CHILD_TYPE, type OverlayChild, overlayLayer } from "./utils/text-view-overlay.js";

type AdwChildSetter =
    | Adw.Bin
    | Adw.BreakpointBin
    | Adw.Clamp
    | Adw.Dialog
    | Adw.NavigationPage
    | Adw.SplitButton
    | Adw.StatusPage
    | Adw.TabOverview
    | Adw.ToastOverlay
    | Adw.Toggle;

type AdwContentSetter = Adw.ApplicationWindow | Adw.BottomSheet | Adw.OverlaySplitView | Adw.Window;
type BreakpointHost = Adw.ApplicationWindow | Adw.Window | Adw.Dialog;
type PrefixSuffixRow = Adw.ActionRow | Adw.EntryRow | Adw.ExpanderRow;
type PackingBar = Gtk.HeaderBar | Gtk.ActionBar | Adw.HeaderBar;

type ShortcutsLibrary = {
    name: string;
    keyAdvice: string;
    refuse: (error: Error) => void;
};

type ShowContent<P extends Gtk.Widget> = (parent: P, child: Gtk.Widget | null) => void;
type PagedContainer = Gtk.Notebook | Gtk.Assistant;
type CustomChildHost = Gtk.PopoverMenu | Gtk.PopoverMenuBar | Gtk.MenuButton;

type CustomChildren = {
    ids: Map<Gtk.Widget, string>;
    connections: [GObject.Object, SignalHandlerId][];
    models: Set<Gio.MenuModel>;
    isSyncing: boolean;
};

type ShownLayout = { layout: Adw.Layout | null; slots: Gio.ListStore };
type OverlayChildPositioner = (area: OverlaySize, natural: OverlaySize) => OverlayChildPosition;
type MenuAttribute = string | boolean | Gio.Icon | null;

const SLOT_SUFFIX = "Slot";
const GOBJECT_LIBRARY = "libgobject-2.0.so.0";
const log: Logger = createLogger("react");
const bufferChildDeprecation = { hasWarned: false };
const childSetter = childSetterSlot<AdwChildSetter>();
const contentSetter = contentSetterSlot<AdwContentSetter>(Gtk.Widget);
const menuButtonChildren: WeakMap<Gtk.MenuButton, Gtk.Widget> = new WeakMap();

const GTK_SHORTCUTS: ShortcutsLibrary = {
    name: "GTK",
    keyAdvice: "the shortcuts window, or the outermost shortcuts element, a key that changes with its content",
    refuse: (error) => {
        throw error;
    },
};

const ADW_SHORTCUTS: ShortcutsLibrary = {
    name: "libadwaita",
    keyAdvice: "the shortcuts dialog a key that changes with its sections and items",
    refuse: reportUnsupportedPlacement,
};

const CONTENT_BUILDING_TYPES = [
    "AdwAboutDialog",
    "AdwAboutWindow",
    "AdwActionRow",
    "AdwAlertDialog",
    "AdwButtonRow",
    "AdwEntryRow",
    "AdwExpanderRow",
    "AdwPreferencesDialog",
    "AdwPreferencesWindow",
    "AdwShortcutsDialog",
    "GtkAboutDialog",
    "GtkAppChooserDialog",
    "GtkAssistant",
    "GtkColorChooserDialog",
    "GtkFileChooserDialog",
    "GtkFontChooserDialog",
    "GtkMessageDialog",
    "GtkPageSetupUnixDialog",
    "GtkPrintUnixDialog",
];

const inactiveToggles: WeakSet<Adw.Toggle> = new WeakSet();
const TEXT_CHILD_ANCHOR_PROP = "textChildAnchor";
const ACTION_GROUP_PREFIX_PROP = "prefix";

const switchState: ElementBehavior<Gtk.Switch> = {
    update: (self, { state: previous }, { state }) => {
        if (state === previous) {
            return ["state"];
        }

        if (previous === undefined) {
            self.on("state-set", isApplyingWrite);
        } else if (state === undefined) {
            self.off("state-set", isApplyingWrite);
        }

        applyMutation(() => {
            const isActive = self.getActive();
            self.setState(state === undefined ? isActive : (state as boolean));
            self.setActive(isActive);
        });

        return ["state"];
    },
};

const followedWidgets: WeakMap<Gtk.EventControllerKey, () => void> = new WeakMap();
const placedInputMethods: WeakMap<Gtk.EventControllerKey, Gtk.IMContext | undefined> = new WeakMap();
const servingInputMethods: WeakSet<Gtk.IMContext> = new WeakSet();
const movedControllers: WeakMap<Gtk.Widget, Gtk.EventController> = new WeakMap();
const selectedReplacedPages: WeakSet<Props> = new WeakSet();
const renderedTabPages: WeakSet<Adw.TabPage> = new WeakSet();
const watchedTabViews: WeakSet<Adw.TabView> = new WeakSet();

const textViewAnchorChildren: ElementBehavior<Gtk.TextView> = {
    attach: (view, child, info) => {
        const anchor = info.props[TEXT_CHILD_ANCHOR_PROP];

        if (!isWidget(child) || !(anchor instanceof Gtk.TextChildAnchor)) {
            return;
        }

        view.addChildAtAnchor(child, anchor);

        return true;
    },
    detach: (view, child) => {
        if (isWidget(child) && child.getParent() === view) {
            view.remove(child);
        }
    },
};

const scrollableWidget = {
    [Symbol.hasInstance]: (value: unknown): value is Gtk.Scrollable & Gtk.Widget =>
        value instanceof Gtk.Scrollable && value instanceof Gtk.Widget,
};

const scrollableChildProp: ElementBehavior = {
    attach: (clamp, child, info) => {
        if (info.slot === "child") {
            refuseUnscrollableChild(clamp, child);
        }
    },
    update: (clamp, _prev, next) => {
        refuseUnscrollableChild(clamp, next.child);

        return undefined;
    },
};

const shownLayouts: WeakMap<Adw.MultiLayoutView, ShownLayout> = new WeakMap();

const setObjectData = t.bind(
    GOBJECT_LIBRARY,
    "g_object_set_data_full",
    [t.object(), t.string(), t.object("full"), t.buffer],
    t.void,
);

const unref = resolveFunction(GOBJECT_LIBRARY, "g_object_unref");

const layoutSlotContent: ElementBehavior<Adw.LayoutSlot> = {
    init: (layoutSlot) => {
        layoutSlot.on("notify::root", () => {
            const view = findLayoutView(layoutSlot);

            if (view !== null) {
                recordLayoutSlot(view, layoutSlot);

                queueMicrotask(() => {
                    fillLayoutSlot(layoutSlot);
                });
            }
        });
    },
    committed: fillLayoutSlot,
};

const multiLayoutSlots: ElementBehavior<Adw.MultiLayoutView> = {
    attach: (view, child, info) => {
        const id = getSlotId(info.slot);

        if (id === null || !isWidget(child)) {
            return;
        }

        view.setChild(id, child);

        return true;
    },
    detach: (view, child, info) => {
        const id = getSlotId(info.slot);

        if (id === null || !isWidget(child)) {
            return;
        }

        if (view.getChild(id) === child) {
            view.setChild(id, new Adw.Bin());
        }
    },
    committed: (view) => {
        for (const layoutSlot of shownLayouts.get(view)?.slots ?? []) {
            if (layoutSlot instanceof Adw.LayoutSlot) {
                fillLayoutSlot(layoutSlot);
            }
        }
    },
};

const defaultLevelOffsets: ReadonlyMap<string, number> = new Map([
    [Gtk.LEVEL_BAR_OFFSET_LOW, 0.25],
    [Gtk.LEVEL_BAR_OFFSET_HIGH, 0.75],
    [Gtk.LEVEL_BAR_OFFSET_FULL, 1],
]);

const parentAllocators: WeakMap<Gtk.Widget, () => void> = new WeakMap();
const shownReplacedLayouts: WeakSet<Props> = new WeakSet();
const customChildren: WeakMap<CustomChildHost, CustomChildren> = new WeakMap();

const customChildSlots: ElementBehavior<CustomChildHost> = {
    attach: (host, child, info) => {
        const id = customChildId(info.slot);

        if (id === null || !isWidget(child)) {
            return;
        }

        const state = customChildren.getOrInsertComputed(host, () => ({
            ids: new Map(),
            connections: [],
            models: new Set(),
            isSyncing: false,
        }));

        state.ids.set(child, id);
        syncCustomChildren(host, state);

        return true;
    },
    detach: (host, child) => {
        const state = customChildren.get(host);

        if (state === undefined || !isWidget(child)) {
            return;
        }

        state.ids.delete(child);
        child.unparent();

        if (state.ids.size === 0) {
            disconnectAll(state);
        }
    },
};

const presentedPopovers: WeakSet<Gtk.Popover> = new WeakSet();
const openPopovers: WeakSet<Gtk.Popover> = new WeakSet();
const waitingPopovers: WeakSet<Gtk.Popover> = new WeakSet();
const mountedPopovers: WeakSet<Gtk.Popover> = new WeakSet();

const popoverVisibility: ElementBehavior<Gtk.Popover> = {
    update: (popover, prev, next) => {
        const isRevealed = revealedVisibility(popover);

        if (isRevealed !== undefined) {
            if (isRevealed) {
                openPopover(popover);
            }
        } else if (opensByDefault(popover, next) || (next.visible === true && prev.visible !== true)) {
            openPopover(popover);
        } else if (next.visible === false) {
            closePopover(popover, true);
        } else if (next.visible === undefined && prev.visible !== undefined) {
            closePopover(popover, !future.v3ControlledRestore);
        }

        return ["visible", "defaultVisible"];
    },
};

const glAreaRender: ElementBehavior<Gtk.GLArea> = {
    update: (area, prev, next) => {
        if (!Object.is(prev.onRender, next.onRender)) {
            area.queueRender();
        }

        return undefined;
    },
};

const overlayChildPositioners: WeakMap<Gtk.Widget, OverlayChildPositioner | null> = new WeakMap();
const positioningOverlays: WeakSet<Gtk.Overlay> = new WeakSet();

const overlayChildPosition: ElementBehavior<Gtk.Overlay> = {
    update: (overlay, prev, next) => {
        if (!Object.is(prev.onGetChildPosition, next.onGetChildPosition)) {
            if (positioningOverlays.has(overlay)) {
                placePositionedChildren(overlay);
            }

            overlay.queueAllocate();
        }

        return undefined;
    },
};

const scalesPlacingMarks: WeakSet<Gtk.Scale> = new WeakSet();

const spinOutput: ElementBehavior<Gtk.SpinButton | Adw.SpinRow> = {
    update: (spin, prev, next) => {
        if (!Object.is(prev.onOutput, next.onOutput) && spin.getRealized() && focusWithin(spin) === null) {
            applyWrite("value", () => {
                spin.getAdjustment().emit("value-changed");
            });
        }

        return undefined;
    },
};

const actionGroupWidgets: WeakMap<Gio.ActionGroup, Gtk.Widget> = new WeakMap();
const heldActionGroups: WeakMap<Gtk.Widget, Map<Gio.ActionGroup, string>> = new WeakMap();

const actionGroupPrefixes: ElementBehavior<Gio.ActionGroup> = {
    update: (group, prev, next) => {
        const widget = actionGroupWidgets.get(group);

        if (widget !== undefined && actionGroupPrefix(prev) !== actionGroupPrefix(next)) {
            actionGroupsFor(widget).set(group, actionGroupPrefix(next));
            insertHeldActionGroup(widget, actionGroupPrefix(prev));
            insertHeldActionGroup(widget, actionGroupPrefix(next));
        }

        return [ACTION_GROUP_PREFIX_PROP];
    },
};

const commitCallback: ElementBehavior<Gtk.Widget, { runOnCommit?: (widget: Gtk.Widget) => void }> = {
    update: () => ["runOnCommit"],
    committed: (widget, { runOnCommit }) => {
        runOnCommit?.(widget);
    },
};

const existingActionGroups: ElementBehavior<Gtk.Widget> = {
    update: (widget, prev, next) => {
        const previous = actionGroupsByPrefix(prev);
        const current = actionGroupsByPrefix(next);

        for (const prefix of new Set([...Object.keys(previous), ...Object.keys(current)])) {
            const group = current[prefix] ?? null;

            if (group !== (previous[prefix] ?? null)) {
                insertHeldActionGroup(widget, prefix, group);
            }
        }

        return isPlainObject(next.actionGroups) ? ["actionGroups"] : undefined;
    },
};

const isPlainWindow = (window: Gtk.Window): boolean => !(window instanceof Gtk.ShortcutsWindow);

const addBreakpointsFrom = (host: BreakpointHost, _breakpoint: Adw.Breakpoint, info: PlaceInfo): void => {
    for (const breakpoint of info.children.slice(info.index)) {
        if (breakpoint instanceof Adw.Breakpoint) {
            host.addBreakpoint(breakpoint);
        }
    }
};

const breakpoints = slot<BreakpointHost, Adw.Breakpoint>("breakpoints", Adw.Breakpoint, {
    attach: (host, breakpoint, info) => {
        const condition = takeActivityHidden(breakpoint)?.get("condition");

        if (condition instanceof Adw.BreakpointCondition) {
            breakpoint.setCondition(condition);
        }

        addBreakpointsFrom(host, breakpoint, info);
    },
    reorder: addBreakpointsFrom,
    detach: (_host, breakpoint, info) => {
        if (!info.isParentRemoved) {
            setActivityHidden(breakpoint, new Map([["condition", breakpoint.getCondition()]]));
            breakpoint.setCondition(null);
        }
    },
});

const prefixSuffix = [
    methodSlot<PrefixSuffixRow, Gtk.Widget>("prefix", Gtk.Widget, "addPrefix", "remove"),
    methodSlot<PrefixSuffixRow, Gtk.Widget>("suffix", Gtk.Widget, "addSuffix", "remove"),
];

const suffixChildren = methodSlot<Adw.ActionRow | Adw.EntryRow, Gtk.Widget>(
    "children",
    Gtk.Widget,
    "addSuffix",
    "remove",
);

const expanderRows = slot<Adw.ExpanderRow, Gtk.Widget>(
    "children",
    Gtk.Widget,
    rowHooks<Adw.ExpanderRow>(Gtk.ListBoxRow, (expander, row) => {
        expander.addRow(row);
    }),
);

const barPacking = [
    methodSlot<PackingBar, Gtk.Widget>("start", Gtk.Widget, "packStart", "remove"),
    methodSlot<PackingBar, Gtk.Widget>("end", Gtk.Widget, "packEnd", "remove"),
    methodSlot<PackingBar, Gtk.Widget>("children", Gtk.Widget, "packStart", "remove"),
];

const notebookActionWidget = (slotName: string, packType: Gtk.PackType): ElementBehavior =>
    holdingOneChild(
        slot<Gtk.Notebook, Gtk.Widget>(slotName, Gtk.Widget, {
            attach: (notebook, widget) => {
                notebook.setActionWidget(widget, packType);
            },
            detach: (notebook, widget, info) => {
                if (notebook.getActionWidget(packType) === widget) {
                    notebook.setActionWidget(info.remaining.at(-1) ?? null, packType);
                }
            },
        }),
    );

/**
 * TODO: GTK 4.22 leaves a menu button's child inside the container it built for that child when another child, a
 * label or an icon name replaces it, until the container is finalized, which a JavaScript wrapper of the container
 * delays. Remove once a GTK release unparents the child itself and GTKX requires it.
 * https://gitlab.gnome.org/GNOME/gtk/-/blob/4.22.5/gtk/gtkmenubutton.c#L1493
 * https://github.com/gtkx-org/gtkx/issues/1976
 */
const setMenuButtonChild = (button: Gtk.MenuButton, child: Gtk.Widget | null): void => {
    const shown = menuButtonChildren.get(button);

    if (shown !== child || button.getChild() !== child) {
        shown?.unparent();
    }

    button.setChild(child);

    if (child === null) {
        menuButtonChildren.delete(button);
    } else {
        menuButtonChildren.set(button, child);
    }
};

const menuButtonChild = holdingOneChild(
    slot<Gtk.MenuButton, Gtk.Widget>("children", Gtk.Widget, {
        attach: (button, child) => {
            setMenuButtonChild(button, child);
        },
        detach: (button, _child, info) => {
            setMenuButtonChild(button, info.remaining.at(-1) ?? null);
        },
    }),
);

const shortcutsSlot = <P extends GObject.Object, C extends GObject.Object>(
    library: ShortcutsLibrary,
    childClass: abstract new (...args: never[]) => C,
    add: (parent: P, child: C) => void,
): ElementBehavior => {
    const refuse = (parent: P): void => {
        library.refuse(
            new Error(
                `<${getTypeName(parent)}> can only add a child after the others: ${library.name} has no way to ` +
                    `remove or move one. Give ${library.keyAdvice}, so React builds a new one.`,
            ),
        );
    };

    return keepingChildren(
        slot<P, C>("children", childClass, {
            attach: (parent, child, info) => {
                if (info.children.at(-1) !== child) {
                    refuse(parent);
                }

                add(parent, child);
            },
            reorder: refuse,
            detach: (parent, _child, info) => {
                if (!info.isParentRemoved) {
                    refuse(parent);
                }
            },
        }),
    );
};

const buildsOwnContent = (object: GObject.Object): boolean =>
    CONTENT_BUILDING_TYPES.some((name) => typeIsA(getInstanceType(object), typeFromName(name)));

const reportReplacedContent = (parent: GObject.Object, child: Gtk.Widget, placement: string): void => {
    reportUnsupportedPlacement(
        new Error(
            `<${getTypeName(child)}> ${placement} <${getTypeName(parent)}>: <${getTypeName(parent)}> builds its own ` +
                "content, and its library shows this child in place of it.",
        ),
    );
};

const contentReplacingSlot = <P extends Gtk.Widget>(
    slotName: string,
    placement: string,
    show: ShowContent<P>,
): ElementBehavior =>
    refusingChildren(
        slot<P, Gtk.Widget>(slotName, Gtk.Widget, {
            accepts: buildsOwnContent,
            attach: (parent, child) => {
                reportReplacedContent(parent, child, placement);
                show(parent, child);
            },
            detach: (parent, _child, info) => {
                show(parent, info.remaining.at(-1) ?? null);
            },
        }),
    );

const contentReplacingProp = <P extends Gtk.Widget>(prop: string, show: ShowContent<P>): ElementBehavior[] => {
    const placement = `cannot be passed as ${prop} of`;

    return [
        contentReplacingSlot(prop, placement, show),
        {
            update: (parent, prev, next) => {
                const child = next[prop];

                if (
                    child instanceof Gtk.Widget &&
                    child !== prev[prop] &&
                    buildsOwnContent(parent) &&
                    !typeInfoFor(getTypeName(parent)).unsupportedProps.has(prop)
                ) {
                    reportReplacedContent(parent, child, placement);
                }

                return undefined;
            },
        },
    ];
};

const contentReplacingChild = <P extends Gtk.Widget>(prop: string, show: ShowContent<P>): ElementBehavior[] => [
    contentReplacingSlot("children", "cannot be a child of", show),
    ...contentReplacingProp(prop, show),
];

/**
 * TODO: GTK 4.22 names a notebook's tab for assistive technologies only when it inserts the page, before GTKX sets the
 * page's `tabLabel` or `tab`, and keeps that name when the label changes. Remove this and the relations that
 * `setPageTab` updates once a GTK release names the tab after its current label and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2649
 */
const setPageTabLabel = (page: Gtk.NotebookPage, text: string | null): void => {
    page.tabLabel = text;
    page.tab?.getParent()?.updateProperty([Gtk.AccessibleProperty.LABEL], [text ?? ""]);
};

const setPageTab = (page: Gtk.NotebookPage, tab: Gtk.Widget | null): void => {
    const child = page.getChild();
    const notebook = child?.getParent()?.getAncestor(Gtk.Notebook);

    if (child === null || !(notebook instanceof Gtk.Notebook)) {
        return;
    }

    page.tab?.getParent()?.resetRelation(Gtk.AccessibleRelation.LABELLED_BY);
    notebook.setTabLabel(child, tab);
    tab?.getParent()?.updateRelation([Gtk.AccessibleRelation.LABELLED_BY], [[tab]]);
    const text = page.tabLabel;

    if (tab === null && text !== null) {
        applyWrite("tabLabel", () => {
            page.tabLabel = text;
        });
    }
};

/**
 * TODO: GTK 4.22 leaves the widget of a removed assistant page in the stack that showed it, so the widget cannot be
 * added to an assistant again. Drop the removal from that stack once a GTK release removes the widget itself and GTKX
 * requires it.
 * https://github.com/gtkx-org/gtkx/issues/2045
 */
const removeAssistantPage = (assistant: Gtk.Assistant, child: Gtk.Widget): void => {
    const pages = Array.from({ length: assistant.getNPages() }, (_, index) => assistant.getNthPage(index));
    assistant.removePage(pages.indexOf(child));
    const stack = child.getParent();

    if (stack instanceof Gtk.Stack) {
        stack.remove(child);
    }
};

const preferencesPages = methodSlot<PreferencesHost, Adw.PreferencesPage>(
    "children",
    Adw.PreferencesPage,
    "add",
    "remove",
);

const subpages = slot<PreferencesHost, Adw.NavigationPage>("children", Adw.NavigationPage, {
    attach: (host, _page, info) => {
        recordSubpages(host, info.children as readonly Adw.NavigationPage[]);
    },
    detach: (host, _page, info) => {
        recordSubpages(host, info.remaining);
    },
    reorder: (host, _page, info) => {
        reorderSubpages(host, info.children as readonly Adw.NavigationPage[]);
    },
});

const toasts = slot<Adw.ToastOverlay | PreferencesHost, Adw.Toast>("children", Adw.Toast, {
    attach: (host, toast) => {
        host.addToast(toast);
    },
    detach: (_host, toast) => {
        applyMutation(() => {
            toast.dismiss();
        });
    },
    reorder: () => undefined,
});

const extraChild = setterSlot<Adw.AlertDialog | Adw.MessageDialog, Gtk.Widget>("children", Gtk.Widget, "setExtraChild");

const applyResponseState = (dialog: Adw.AlertDialog, response: AlertDialogResponse): void => {
    dialog.setResponseAppearance(response.id, response.appearance ?? Adw.ResponseAppearance.DEFAULT);
    dialog.setResponseEnabled(response.id, response.isEnabled ?? true);
};

const keepingSelectedItem = (sidebar: Adw.Sidebar | null, move: () => void): void => {
    const item = sidebar?.getSelectedItem() ?? null;
    move();

    if (item !== null) {
        sidebar?.setSelected(item.getIndex());
    }
};

const sidebarSections = indexedSlot<Adw.Sidebar, Adw.SidebarSection>(
    "children",
    Adw.SidebarSection,
    (sidebar, _section, move) => {
        keepingSelectedItem(sidebar, move);
    },
);

const sidebarItems = indexedSlot<Adw.SidebarSection, Adw.SidebarItem>(
    "children",
    Adw.SidebarItem,
    (section, _item, move) => {
        keepingSelectedItem(section.getSidebar(), move);
    },
);

const toggles = appending(
    slot<Adw.ToggleGroup, Adw.Toggle>("children", Adw.Toggle, {
        attach: (group, toggle) => {
            const active = group.getActive();
            group.add(toggle);

            if (inactiveToggles.delete(toggle)) {
                group.setActive(active);
            }
        },
        detach: (group, toggle) => {
            if (group.getActive() !== toggle.getIndex()) {
                inactiveToggles.add(toggle);
            }

            group.remove(toggle);
        },
    }),
);

const keepingSelectedRow = (list: Gtk.ListBox, row: Gtk.ListBoxRow, move: () => void): void => {
    const isSelected = list.getSelectedRow() === row;

    if (isSelected) {
        list.unselectRow(row);
    }

    move();

    if (isSelected) {
        list.selectRow(row);
    }
};

const keepingSelectedChild = (flow: Gtk.FlowBox, child: Gtk.FlowBoxChild, move: () => void): void => {
    const [selected, ...others] = flow.getSelectedChildren();
    const isSelected = selected === child && others.length === 0;

    if (isSelected) {
        flow.unselectChild(child);
    }

    move();
    unsettleCursor(flow);

    if (isSelected) {
        flow.selectChild(child);
    }
};

const isWidget = childMatcher(Gtk.Widget);

const tabExtraDropTarget = value<Adw.TabBar | Adw.TabOverview, DropTargetSetup | null>(
    "extraDropTarget",
    (tabs, target) => tabs.setupExtraDropTarget(target?.actions ?? 0, target?.types ?? null),
    null,
);

const sidebarDropTarget = value<Adw.Sidebar, DropTargetSetup | null>(
    "dropTarget",
    (sidebar, target) => {
        sidebar.setupDropTarget(target?.actions ?? 0, target?.types ?? null);
    },
    null,
);

const checkButtonUnderline = value<Gtk.CheckButton, boolean>(
    "useUnderline",
    (button, shouldUseUnderline) => {
        button.setUseUnderline(shouldUseUnderline);
        const label = button.getLabel();

        if (label !== null) {
            applyWrite("label", () => button.setLabel(label));
        }
    },
    false,
);

const unsetInputMethod = (controller: Gtk.EventControllerKey, im: Gtk.IMContext, widget: Gtk.Widget | null): void => {
    if (widget?.getNative() === null || widget?.hasFocus() === true) {
        im.focusOut();
    }

    controller.setImContext(null);
    im.setClientWidget(null);
    servingInputMethods.delete(im);
};

const setInputMethod = (controller: Gtk.EventControllerKey, im: Gtk.IMContext, client: Gtk.Widget | null): void => {
    const isNewlyServing = client !== null && !servingInputMethods.has(im);

    if (isNewlyServing) {
        im.setClientWidget(client);
        servingInputMethods.add(im);
    }

    if (controller.getImContext() === null) {
        controller.setImContext(im);
    }

    if (isNewlyServing && client.hasFocus()) {
        im.focusIn();
    }
};

const settleInputMethod = (controller: Gtk.EventControllerKey, widget: Gtk.Widget | null): void => {
    const im = placedInputMethods.get(controller);
    const current = controller.getImContext();
    const client = widget?.getRealized() === true ? widget : null;
    const isReplaced = current !== null && current !== im;

    if (current !== null && (isReplaced || client === null)) {
        unsetInputMethod(controller, current, widget);
    }

    if (im !== undefined && (isReplaced || client !== null)) {
        setInputMethod(controller, im, client);
    }
};

const settleInputMethodAfterHandlers = (controller: Gtk.EventControllerKey, widget: Gtk.Widget | null): void => {
    queueMicrotask(() => {
        settleInputMethod(controller, widget);
    });
};

const serveClientWidget = (controller: Gtk.EventControllerKey, widget: Gtk.Widget): void => {
    const im = placedInputMethods.get(controller);

    if (im !== undefined && !servingInputMethods.has(im) && (controller.getImContext() ?? im) === im) {
        settleInputMethod(controller, widget);
    } else {
        settleInputMethodAfterHandlers(controller, widget);
    }
};

const followClientWidget = (controller: Gtk.EventControllerKey): void => {
    const widget = controller.getWidget();

    if (widget === null || placedInputMethods.get(controller) === undefined || followedWidgets.has(controller)) {
        return;
    }

    const handlers = [
        widget.connect("realize", () => {
            serveClientWidget(controller, widget);
        }),
        widget.connect("unrealize", () => {
            settleInputMethodAfterHandlers(controller, widget);
        }),
    ];

    if (widget.getRealized()) {
        serveClientWidget(controller, widget);
    }

    followedWidgets.set(controller, () => {
        for (const handler of handlers) {
            widget.disconnect(handler);
        }
    });
};

const keyControllerInputMethod = holdingOneChild(
    slot<Gtk.EventControllerKey, Gtk.IMContext>("children", Gtk.IMContext, {
        attach: (controller, im) => {
            placedInputMethods.set(controller, im);

            if (controller.getImContext() === null) {
                controller.setImContext(im);
            } else {
                settleInputMethodAfterHandlers(controller, controller.getWidget());
            }
        },
        detach: (controller, _im, info) => {
            placedInputMethods.set(controller, info.remaining.at(-1));
            followedWidgets.get(controller)?.();
            followedWidgets.delete(controller);
            settleInputMethodAfterHandlers(controller, controller.getWidget());
        },
    }),
);

/**
 * TODO: GTK 4.22 expects a widget's controllers to stay in place while it runs their handlers. A removed controller is
 * therefore reset at once and leaves its widget after the running handlers have returned, and one that moves is added
 * again after that. Use `methodSlot` once every GTK release that GTKX supports allows a handler to remove controllers,
 * or GTKX requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/4040
 */
const controllerSlot = appending(
    slot<Gtk.Widget, Gtk.EventController>("controllers", Gtk.EventController, {
        attach: (widget, controller) => {
            if (controller.getWidget() === null && !movedControllers.has(widget)) {
                widget.addController(controller);

                return;
            }

            movedControllers.set(widget, controller);

            queueMicrotask(() => {
                widget.addController(controller);

                if (movedControllers.get(widget) === controller) {
                    movedControllers.delete(widget);
                }
            });
        },
        detach: (widget, controller) => {
            controller.reset();

            queueMicrotask(() => {
                widget.removeController(controller);
            });
        },
    }),
);

const tabViewParent = (child: Gtk.Widget | null): Adw.TabView | null => {
    for (let parent = child?.getParent() ?? null; parent !== null; parent = parent.getParent()) {
        if (parent instanceof Adw.TabView) {
            return parent;
        }
    }

    return null;
};

const tabInsertionPosition = (view: Adw.TabView, info: PlaceInfo): number => {
    const successor = info.children
        .slice(info.index + 1)
        .find(
            (child) => child instanceof Gtk.Widget && tabViewParent(child) === view && !view.getPage(child).getPinned(),
        );

    return successor instanceof Gtk.Widget ? view.getPagePosition(view.getPage(successor)) : view.getNPages();
};

const insertShownPage = (container: PagedContainer, info: PlaceInfo, insert: () => number): number => {
    const position = insert();

    if (selectedReplacedPages.delete(info.props)) {
        container.setCurrentPage(position);
    }

    return position;
};

const recordShownPage = (container: PagedContainer, child: Gtk.Widget, props: Props): void => {
    if (container.getNthPage(container.getCurrentPage()) === child) {
        selectedReplacedPages.add(props);
    }
};

const warnRefusedTabClose = (view: Adw.TabView, page: Adw.TabPage): void => {
    warnDismissal(
        "AdwTabView:close-page",
        `<AdwTabPage title="${page.getTitle()}"> was asked to close, but its ${describeElement(view, {})} has no ` +
            "onClosePage handler, so the tab stays. Remove the page from your state in onClosePage and call " +
            "closePageFinish(page, true), or return false to let libadwaita close it.",
    );
};

const hasOtherClosePageHandler = (view: Adw.TabView, ownHandler: SignalHandlerId): boolean => {
    GObject.signalHandlerBlock(view, ownHandler);

    try {
        const match = GObject.SignalMatchType.ID | GObject.SignalMatchType.UNBLOCKED;

        return (
            findNativeSignalHandler(
                getHandle(view),
                match,
                { id: GObject.signalLookup("close-page", Adw.TabView), detail: 0 },
                null,
            ) !== 0n
        );
    } finally {
        GObject.signalHandlerUnblock(view, ownHandler);
    }
};

const watchTabView = (view: Adw.TabView): void => {
    if (watchedTabViews.has(view)) {
        return;
    }

    watchedTabViews.add(view);
    watchTabPageOrigins(view, (page) => renderedTabPages.has(page));

    const ownHandler = view.connect("close-page", (page) => {
        if (isApplyingWrite() || !renderedTabPages.has(page) || page.getPinned()) {
            return false;
        }

        if (hasOtherClosePageHandler(view, ownHandler)) {
            return false;
        }

        view.closePageFinish(page, false);

        if (process.env.NODE_ENV !== "production") {
            warnRefusedTabClose(view, page);
        }

        return true;
    });
};

const attachTabPage = (view: Adw.TabView, child: Gtk.Widget, info: PlaceInfo): Adw.TabPage => {
    const page =
        info.props.parent instanceof Adw.TabPage
            ? view.addPage(child, info.props.parent)
            : view.insert(child, tabInsertionPosition(view, info));

    if (selectedReplacedPages.delete(info.props)) {
        view.setSelectedPage(page);
    }

    watchTabView(view);
    renderedTabPages.add(page);

    return page;
};

const closeTabPage = (view: Adw.TabView, page: Adw.TabPage, props: Props): void => {
    const bin = page.getChild().getParent();

    if (view.getSelectedPage() === page) {
        selectedReplacedPages.add(props);
    }

    renderedTabPages.delete(page);
    view.setPagePinned(page, false);
    view.closePage(page);

    if (tabViewParent(page.getChild()) === view) {
        view.closePageFinish(page, true);
    }

    if (bin instanceof Adw.Bin) {
        bin.setChild(null);
    }
};

const orderTabPages = (view: Adw.TabView, children: readonly Gtk.Widget[]): void => {
    const pages = children.filter((child) => tabViewParent(child) === view).map((child) => view.getPage(child));
    const ordered = [...pages.filter((page) => page.getPinned()), ...pages.filter((page) => !page.getPinned())];
    const known = new Set(pages);
    const positions = itemRange(0, view.getNPages()).filter((index) => known.has(view.getNthPage(index)));

    for (const [index, position] of positions.entries()) {
        const page = ordered[index];

        if (page !== undefined && view.getPagePosition(page) !== position) {
            view.reorderPage(page, position);
        }
    }
};

const orderNotebookPages = (notebook: Gtk.Notebook, children: readonly Gtk.Widget[]): void => {
    for (const [index, child] of children.entries()) {
        if (notebook.getNthPage(index) !== child) {
            notebook.reorderChild(child, index);
        }
    }
};

const orderColumns = (view: Gtk.ColumnView, children: readonly Gtk.ColumnViewColumn[]): void => {
    const columns = view.getColumns();

    for (const [index, column] of children.entries()) {
        if (columns.getItem(index) !== column) {
            view.insertColumn(index, column);
        }
    }
};

const addViewStackPage = (stack: Adw.ViewStack, child: Gtk.Widget, info: SlotPlaceInfo): Adw.ViewStackPage => {
    const title = info.typeName === "AdwViewStackPage" ? info.props.title : null;

    return typeof title === "string" ? stack.addTitled(child, null, "") : stack.add(child);
};

const removeLevelOffset = (bar: Gtk.LevelBar, { name }: LevelBarOffset): void => {
    const value = defaultLevelOffsets.get(name);

    if (value === undefined) {
        bar.removeOffsetValue(name);
    } else {
        bar.addOffsetValue(name, Math.min(Math.max(value, bar.getMinValue()), bar.getMaxValue()));
    }
};

const removeViewStackPage = (stack: Adw.ViewStack, child: Gtk.Widget): void => {
    if (stack.getVisibleChild() !== child) {
        stack.getPage(child).setVisible(false);
    }

    stack.remove(child);
};

const emptyDroppedTab = (tab: Adw.Toggle): void => {
    const controller = tab.getChild()?.observeControllers().getItem(0);

    if (controller instanceof Gtk.DropControllerMotion) {
        controller.emit("leave");
    }

    tab.setChild(null);
};

const watchDroppedTabs = (switcher: Adw.InlineViewSwitcher): void => {
    const group = switcher.getFirstChild();

    if (!(group instanceof Adw.ToggleGroup)) {
        return;
    }

    const tabs: Adw.Toggle[] = [];

    group.on("notify::n-toggles", () => {
        const added = group.getToggle(tabs.length);

        if (added !== null) {
            tabs.push(added);

            return;
        }

        for (const tab of tabs.splice(0)) {
            emptyDroppedTab(tab);
        }
    });
};

const distanceFromCenter = (carousel: Adw.Carousel, page: Gtk.Widget): number => {
    const [, bounds] = page.computeBounds(carousel);
    const center = bounds.getCenter();

    return Math.hypot(center.x - carousel.getWidth() / 2, center.y - carousel.getHeight() / 2);
};

const findShownPage = (carousel: Adw.Carousel): Gtk.Widget | undefined => {
    const page = shownPages.get(carousel);

    return page?.getParent() === carousel
        ? page
        : getCarouselPages(carousel)
              .toSorted((first, second) => distanceFromCenter(carousel, first) - distanceFromCenter(carousel, second))
              .at(0);
};

const watchScroll = (carousel: Adw.Carousel, clock: Gdk.FrameClock, onScroll: () => void): void => {
    carousel.on("notify::position", onScroll);

    clock.once(
        "update",
        () => {
            carousel.off("notify::position", onScroll);
        },
        true,
    );

    clock.requestPhase(Gdk.FrameClockPhase.UPDATE);
};

/**
 * TODO: libadwaita 1.9 does not follow the page a carousel shows when several of its pages are reordered, added or
 * removed at once, and may show another page. Remove this once a libadwaita release keeps the shown page and GTKX
 * requires it.
 * https://github.com/gtkx-org/gtkx/issues/2642
 */
const keepShownPage = (carousel: Adw.Carousel): void => {
    const clock = carousel.getFrameClock();

    if (formerIndices.has(carousel) || clock === null || carousel.getWidth() === 0) {
        return;
    }

    const shown = findShownPage(carousel);
    let isScrolling = !Number.isInteger(carousel.getPosition());

    formerIndices.set(
        carousel,
        getCarouselPages(carousel).findIndex((page) => page === shown),
    );

    watchScroll(carousel, clock, () => {
        isScrolling = true;
    });

    afterLayout(carousel, () => {
        formerIndices.delete(carousel);

        if (shown?.getParent() === carousel && !isScrolling) {
            applyWrite("page", () => {
                carousel.scrollTo(shown, false);
            });
        }
    });
};

const warnBufferChild = (): void => {
    if (process.env.NODE_ENV === "production" || bufferChildDeprecation.hasWarned) {
        return;
    }

    bufferChildDeprecation.hasWarned = true;

    log.warn(
        "A <GtkTextBuffer> child of a <GtkTextView> is deprecated and will be removed in GTKX 3. Pass it as the " +
            "view's buffer instead: buffer={<GtkTextBuffer />}.",
    );
};

const textViewBufferChild: ElementBehavior = holdingOneChild(
    slot<Gtk.TextView, Gtk.TextBuffer>("children", Gtk.TextBuffer, {
        attach: (view, buffer) => {
            warnBufferChild();
            view.setBuffer(buffer);
        },
        detach: (view, _buffer, info) => {
            view.setBuffer(info.remaining.at(-1) ?? null);
        },
    }),
);

const textViewOverlay = slot<Gtk.TextView, Gtk.Widget>("overlay", Gtk.Widget, {
    attach: (view, child, info) => {
        overlayLayer(view).insertChildAfter(child, info.sibling as Gtk.Widget | null);
    },
    detach: (view, child) => {
        overlayLayer(view).remove(child);
    },
    reorder: (view, child, info) => {
        overlayLayer(view).reorderChildAfter(child, info.sibling as Gtk.Widget | null);
    },
});

const refuseUnscrollableChild = (clamp: GObject.Object, child: unknown): void => {
    if (child instanceof Gtk.Widget && !(child instanceof scrollableWidget)) {
        throw new Error(
            `<${getTypeName(child)}> cannot be passed as child: <${getTypeName(clamp)}> takes only GtkScrollable ` +
                "widgets as child.",
        );
    }
};

const parentAllocator = (child: Gtk.Widget): (() => void) =>
    parentAllocators.getOrInsertComputed(child, () => () => {
        child.getParent()?.queueAllocate();
    });

const overlaySlot = (name: string) =>
    slot<Gtk.Overlay, Gtk.Widget>(name, Gtk.Widget, {
        attach: (overlay, child, info) => {
            const allocate = parentAllocator(child);
            overlay.addOverlay(child);
            insertInOrder(overlay, child, info);
            child.on("notify::halign", allocate).on("notify::valign", allocate);
        },
        detach: (overlay, child) => {
            const allocate = parentAllocator(child);
            child.off("notify::halign", allocate).off("notify::valign", allocate);
            overlay.removeOverlay(child);
        },
        reorder: insertInOrder,
    });

const controllerShortcuts = (name: string) =>
    methodSlot<Gtk.ShortcutController, Gtk.Shortcut>(name, Gtk.Shortcut, "addShortcut", "removeShortcut");

const refuseLooseContent = (view: Adw.MultiLayoutView, { slot: name, typeName }: SlotPlaceInfo): void => {
    if (name === "children" && typeName !== "AdwLayout") {
        throw new Error(
            `<${typeName}> cannot be a child of <${getTypeName(view)}>. Put it in an <AdwLayout>, or pass it as the prop ` +
                "of the <AdwLayoutSlot> that shows it, such as sidebarSlot for the id sidebar.",
        );
    }
};

const multiLayoutLayouts = (name: string) =>
    slot<Adw.MultiLayoutView, Gtk.Widget>(name, Gtk.Widget, {
        attach: (view, content, info) => {
            refuseLooseContent(view, info);
            const layout = new Adw.Layout({ content });
            view.addLayout(layout);

            if (shownReplacedLayouts.delete(info.props)) {
                view.setLayout(layout);
            }

            return layout;
        },
        reorder: (_view, _content, info) => info.adopted,
        detach: (view, _content, info) => {
            if (info.adopted instanceof Adw.Layout) {
                if (view.getLayout() === info.adopted) {
                    shownReplacedLayouts.add(info.props);
                }

                view.removeLayout(info.adopted);
            }
        },
    });

const menuAttributeValue = (value: MenuAttribute): GLib.Variant | null => {
    if (value instanceof Gio.Icon) {
        return value.serialize();
    }

    return value === null || value === false ? null : GLib.Variant.newString(String(value));
};

const menuItemAttributes = Object.entries(MENU_ITEM_ATTRIBUTES).map(([prop, attribute]) =>
    value<Gio.MenuItem, MenuAttribute>(prop, (item, next) => {
        item.setAttributeValue(attribute, menuAttributeValue(next));
    }),
);

const menuItemLink = (
    prop: "submenu" | "section",
    setter: "setSubmenu" | "setSection",
): ElementBehavior<Gio.MenuItem>[] => [
    setterSlot<Gio.MenuItem, Gio.MenuModel>(prop, Gio.MenuModel, setter),
    value<Gio.MenuItem, unknown>(prop, (item, model) => {
        if (model instanceof Gio.MenuModel) {
            item[setter](model);
        }
    }),
];

const customChildMenu = (host: CustomChildHost): Gtk.PopoverMenu | Gtk.PopoverMenuBar | null => {
    if (!(host instanceof Gtk.MenuButton)) {
        return host;
    }

    const popover = host.getPopover();

    return popover instanceof Gtk.PopoverMenu ? popover : null;
};

const hasCustomItem = (model: Gio.MenuModel, position: number, count: number): boolean =>
    itemRange(position, count).some(
        (index) =>
            model.getItemAttributeValue(index, MENU_ITEM_ATTRIBUTES.custom, null) !== null ||
            linkedMenuModels(model, index).some((linked) => hasCustomItem(linked, 0, linked.getNItems())),
    );

const disconnectAll = (state: CustomChildren): void => {
    for (const [object, handlerId] of state.connections.splice(0)) {
        object.disconnect(handlerId);
    }

    state.models.clear();
};

const watchLinkedModels = (
    host: CustomChildHost,
    state: CustomChildren,
    model: Gio.MenuModel,
    { position, count, isBar }: { position: number; count: number; isBar: boolean },
): void => {
    for (const index of itemRange(position, count)) {
        for (const link of MENU_LINKS) {
            const linked = model.getItemLink(index, link);

            if (linked !== null) {
                watchMenuModel(host, state, linked, isBar && link === Gio.MENU_LINK_SECTION);
            }
        }
    }
};

const watchMenuModel = (host: CustomChildHost, state: CustomChildren, model: Gio.MenuModel, isBar: boolean): void => {
    if (state.models.has(model)) {
        return;
    }

    state.models.add(model);

    const handlerId = model.connect(
        "items-changed",
        (position, _removed, added) => {
            if (hasCustomItem(model, position, added)) {
                syncCustomChildren(host, state);
            } else {
                watchLinkedModels(host, state, model, { position, count: added, isBar });
            }
        },
        isBar,
    );

    state.connections.push([model, handlerId]);
    watchLinkedModels(host, state, model, { position: 0, count: model.getNItems(), isBar });
};

/**
 * TODO: GTK 4.22 never prunes its table of custom item slots: removing a `custom` item from a shown model frees
 * the slot and its ID but leaves both in the table, and the next lookup reads freed memory. The `items-changed`
 * handlers connected here run before GTK's own, so a change that adds custom items rebuilds the menu with a new
 * table before GTK applies it. Remove once a GTK release prunes the table and GTKX requires it.
 * https://gitlab.gnome.org/GNOME/gtk/-/blob/4.22.4/gtk/gtkmenusectionbox.c#L210
 * https://github.com/gtkx-org/gtkx/issues/4161
 */
const syncCustomChildren = (host: CustomChildHost, state: CustomChildren): void => {
    if (
        state.isSyncing ||
        didQueueRefill(host, () => {
            syncCustomChildren(host, state);
        })
    ) {
        return;
    }

    state.isSyncing = true;

    try {
        disconnectAll(state);

        for (const child of state.ids.keys()) {
            child.unparent();
        }

        rebuildCustomChildMenu(host, state);
    } finally {
        state.isSyncing = false;
    }

    if (state.ids.size === 0) {
        disconnectAll(state);
    }
};

const rebuildCustomChildMenu = (host: CustomChildHost, state: CustomChildren): void => {
    const menu = customChildMenu(host);
    const model = menu?.getMenuModel() ?? null;

    const onReplaced = () => {
        if (customChildMenu(host) !== menu || menu?.getMenuModel() !== model) {
            syncCustomChildren(host, state);
        }
    };

    state.connections.push([
        host,
        host instanceof Gtk.MenuButton
            ? host.connect("notify::popover", onReplaced)
            : host.connect("notify::menu-model", onReplaced),
    ]);

    if (menu === null) {
        return;
    }

    if (menu !== host) {
        state.connections.push([menu, menu.connect("notify::menu-model", onReplaced)]);
    }

    if (model === null) {
        return;
    }

    const menus = getMenus(host);

    keepingPlaces(menus, () => {
        applyWrite("menuModel", () => {
            const models = menus.map((inner) => inner.getMenuModel());
            emptyMenus(menus);
            watchMenuModel(host, state, model, menu instanceof Gtk.PopoverMenuBar);

            for (const [index, inner] of menus.entries()) {
                inner.setMenuModel(models[index] ?? null);
            }
        });

        for (const [child, id] of state.ids) {
            menu.addChild(child, id);
        }
    });
};

const isCustomChildHost = (object: GObject.Object | null): object is CustomChildHost =>
    object instanceof Gtk.PopoverMenu || object instanceof Gtk.PopoverMenuBar || object instanceof Gtk.MenuButton;

const removeEntry = (menu: Gio.Menu, index: number): void => {
    const menuHost = findMenuHost(menu);
    const { host } = menuHost;
    const hasCustom = hasCustomItem(menu, index, 1);
    removeMenuEntry(menu, index, menuHost, hasCustom);
    const state = isCustomChildHost(host) ? customChildren.get(host) : undefined;

    if (isCustomChildHost(host) && state !== undefined) {
        const queue = hasCustom ? queueRefill : didQueueRefill;

        queue(host, () => {
            syncCustomChildren(host, state);
        });
    }
};

const layoutManagerSlot = holdingOneChild(
    slot<Gtk.Widget, Gtk.LayoutManager>("layoutManager", Gtk.LayoutManager, {
        attach: (widget, manager) => {
            placeLayoutManager(widget, manager);
        },
        detach: (widget, _manager, { isParentRemoved, remaining }) => {
            if (isParentRemoved) {
                widget.setLayoutManager(null);
            } else {
                placeLayoutManager(widget, remaining.at(-1));
            }
        },
    }),
);

const presentWithLayout = (popover: Gtk.Popover): void => {
    if (presentedPopovers.has(popover)) {
        return;
    }

    presentedPopovers.add(popover);
    let surface: Gdk.Surface | null = null;

    const present = (): void => {
        popover.present();
    };

    popover.on("map", () => {
        const parent = popover.getParent();

        if (parent?.getLayoutManager() === null) {
            surface = parent.getNative()?.getSurface() ?? null;
            surface?.on("layout", present);
        }
    });

    popover.on("unmap", () => {
        surface?.off("layout", present);
        surface = null;
    });
};

const showOnceOnScreen = (popover: Gtk.Popover): void => {
    if (!openPopovers.has(popover) || waitingPopovers.has(popover)) {
        return;
    }

    if (recordWhileHidden(popover, "visible", true)) {
        openPopovers.delete(popover);

        return;
    }

    const parent = popover.getParent();
    const wait: [GObject.Object, string] | null = parent === null ? [popover, "notify::parent"] : screenWait(parent);

    if (wait === null) {
        applyWrite("visible", () => {
            popover.setVisible(true);
        });
    } else {
        showAfter(popover, ...wait);
    }
};

const showAfterCommit = (popover: Gtk.Popover): void => {
    queueMicrotask(() => {
        showOnceOnScreen(popover);
    });
};

function showAfter(popover: Gtk.Popover, instance: GObject.Object, signal: string): void {
    waitingPopovers.add(popover);

    onceSignal(instance, signal, () => {
        waitingPopovers.delete(popover);
        showAfterCommit(popover);
    });
}

const opensByDefault = (popover: Gtk.Popover, next: Props): boolean => {
    const isMounting = !mountedPopovers.has(popover);
    mountedPopovers.add(popover);

    return isMounting && next.visible === undefined && next.defaultVisible === true;
};

const openPopover = (popover: Gtk.Popover): void => {
    openPopovers.add(popover);
    showAfterCommit(popover);
};

const closePopover = (popover: Gtk.Popover, isWritten: boolean): void => {
    openPopovers.delete(popover);

    if (isWritten && !recordWhileHidden(popover, "visible", false)) {
        watchHiddenFocus(popover);

        applyWrite("visible", () => {
            popover.setVisible(false);
        });
    }
};

const placeOverlayChild = (child: Gtk.Widget, allocation: Gdk.Rectangle): boolean => {
    const position = overlayChildPositioners.get(child) ?? null;
    const overlay = child.getParent();

    if (position === null || overlay === null) {
        return false;
    }

    const [minimum, natural] = child.getPreferredSize();
    const place = position({ width: overlay.getWidth(), height: overlay.getHeight() }, natural);
    const width = Math.max(minimum.width, Math.round(place.width ?? natural.width));
    const [minimumHeight, naturalHeight] = child.measure(Gtk.Orientation.VERTICAL, width);
    allocation.x = Math.round(place.x);
    allocation.y = Math.round(place.y);
    allocation.width = width;
    allocation.height = Math.max(minimumHeight, Math.round(place.height ?? naturalHeight));

    return true;
};

const placePositionedChildren = (overlay: Gtk.Overlay): void => {
    positioningOverlays.add(overlay);
    overlay.off("get-child-position", placeOverlayChild).on("get-child-position", placeOverlayChild);
};

const placeMarksInRange = (scale: Gtk.Scale): void => {
    if (scalesPlacingMarks.has(scale)) {
        return;
    }

    scalesPlacingMarks.add(scale);
    let adjustment: Gtk.Adjustment | null = null;

    const allocateMarks = (): void => {
        for (let child = scale.getFirstChild(); child !== null; child = child.getNextSibling()) {
            if (child.getCssName() === "marks") {
                child.queueAllocate();
            }
        }
    };

    const followAdjustment = (): void => {
        adjustment?.off("changed", allocateMarks);
        adjustment = scale.getMapped() ? scale.getAdjustment() : null;
        adjustment?.on("changed", allocateMarks);
        allocateMarks();
    };

    scale.on("map", followAdjustment).on("unmap", followAdjustment).on("notify::adjustment", followAdjustment);
    followAdjustment();
};

const realizeUnwrapped = (view: Gtk.TextView): void => {
    let parent: WeakRef<Gtk.Widget> | null = null;

    const setWrapMode = (wrapMode: Gtk.WrapMode): void => {
        applyWrite("wrapMode", () => {
            view.setWrapMode(wrapMode);
        });
    };

    const unwrapUntilMapped = (): void => {
        const wrapMode = view.getWrapMode();
        setWrapMode(Gtk.WrapMode.NONE);

        view.getParent()?.once("map", () => {
            setWrapMode(wrapMode);
        });
    };

    view.on("notify::parent", () => {
        const next = view.getParent();
        parent?.deref()?.off("realize", unwrapUntilMapped);
        next?.on("realize", unwrapUntilMapped);
        parent = next === null ? null : new WeakRef(next);
    });
};

const actionGroupPrefix = (props: Props): string => (props[ACTION_GROUP_PREFIX_PROP] as string | null) ?? "";

const actionGroupsFor = (widget: Gtk.Widget): Map<Gio.ActionGroup, string> =>
    heldActionGroups.getOrInsertComputed(widget, () => new Map());

const insertHeldActionGroup = (widget: Gtk.Widget, prefix: string, group: Gio.ActionGroup | null = null): void => {
    const holding = [...actionGroupsFor(widget)].findLast(([, held]) => held === prefix);
    widget.insertActionGroup(prefix, group ?? holding?.[0] ?? null);
};

const actionGroupsByPrefix = ({ actionGroups }: Props): ActionGroupsByPrefix =>
    isPlainObject(actionGroups) ? (actionGroups as ActionGroupsByPrefix) : {};

const findPosition = (model: Gio.ListModel, item: GObject.Object): number =>
    itemRange(0, model.getNItems()).findIndex((position) => model.getItem(position) === item);

const insertStoreItem = (store: Gio.ListStore, item: GObject.Object, info: PlaceInfo): void => {
    const items = typeIsA(getInstanceType(item), store.getItemType()) ? editedItems(store) : null;

    if (items === null) {
        store.insert(info.index, item);
    } else {
        items.splice(info.index, 0, item);
    }
};

const removeStoreItem = (store: Gio.ListStore, item: GObject.Object): void => {
    const items = editedItems(store);

    if (items === null) {
        store.remove(store.find(item)[1]);
    } else {
        remove(items, item);
    }
};

const BUILTIN_BEHAVIORS: Record<string, ElementConfig<never>> = {
    ...forTypes(
        SINGLE_CHILD_TYPES.filter((type) => type !== "GtkListBoxRow"),
        {
            behaviors: [childSetterSlot()],
        },
    ),
    ...forTypes(["AdwSplitButton", "GtkButton"], {
        behaviors: [replacing(["iconName", "label"], childSetterSlot())],
    }),
    GtkListBoxRow: {
        behaviors: [
            childSetterSlot<Gtk.ListBoxRow>((row) => !buildsOwnContent(row)),
            ...contentReplacingProp<Gtk.ListBoxRow>("child", (row, child) => {
                row.setChild(child);
            }),
            rowHeader,
        ],
    },
    GtkHeaderBar: {
        behaviors: barPacking,
    },
    GtkActionBar: {
        behaviors: [...barPacking, setterSlot<Gtk.ActionBar, Gtk.Widget>("center", Gtk.Widget, "setCenterWidget")],
    },
    GtkWindow: {
        behaviors: [
            ...contentReplacingChild<Gtk.Window>("child", (window, child) => {
                window.setChild(child);
            }),
            childSetterSlot<Gtk.Window>(isPlainWindow),
            commitCallback,
            holdingOneChild(
                slot<Gtk.Window, Gtk.Widget>("titlebar", Gtk.Widget, {
                    attach: (window, titlebar) => {
                        window.setTitlebar(titlebar);
                    },
                    detach: (window, _titlebar, info) => {
                        if (!info.isParentRemoved) {
                            window.setTitlebar(info.remaining.at(-1) ?? null);
                        }
                    },
                }),
            ),
        ],
    },
    GtkShortcutsWindow: {
        behaviors: [
            shortcutsSlot<Gtk.ShortcutsWindow, Gtk.ShortcutsSection>(
                GTK_SHORTCUTS,
                Gtk.ShortcutsSection,
                (window, section) => window.addSection(section),
            ),
        ],
    },
    GtkShortcutsSection: {
        behaviors: [
            shortcutsSlot<Gtk.ShortcutsSection, Gtk.ShortcutsGroup>(
                GTK_SHORTCUTS,
                Gtk.ShortcutsGroup,
                (section, group) => section.addGroup(group),
            ),
        ],
    },
    GtkShortcutsGroup: {
        behaviors: [
            shortcutsSlot<Gtk.ShortcutsGroup, Gtk.ShortcutsShortcut>(
                GTK_SHORTCUTS,
                Gtk.ShortcutsShortcut,
                (group, shortcut) => group.addShortcut(shortcut),
            ),
        ],
    },
    GtkMenuButton: {
        behaviors: [
            replacing(["menuModel"], setterSlot<Gtk.MenuButton, Gtk.Popover>("children", Gtk.Popover, "setPopover")),
            replacing(["iconName", "label"], menuButtonChild),
            customChildSlots,
        ],
    },
    GtkPopover: {
        behaviors: [childSetterSlot(), popoverVisibility],
    },
    GtkPopoverMenu: {
        behaviors: [customChildSlots],
    },
    GtkPopoverMenuBar: {
        behaviors: [customChildSlots],
    },
    GtkCheckButton: {
        behaviors: [checkButtonUnderline, replacing(["label"], childSetterSlot<Gtk.CheckButton>())],
    },
    GtkSwitch: {
        behaviors: [switchState],
    },
    GtkWidget: {
        behaviors: [
            value<Gtk.Widget, Gtk.TextDirection | null>(
                "textDirection",
                (widget, direction) => widget.setDirection(direction ?? Gtk.TextDirection.NONE),
                Gtk.TextDirection.NONE,
            ),
            {
                update: () => [TEXT_CHILD_ANCHOR_PROP],
            },
            attachingOnCommit(
                slot<Gtk.Widget, Gtk.Popover>("children", Gtk.Popover, {
                    attach: (parent, popover) => {
                        popover.setParent(parent);
                        presentWithLayout(popover);
                    },
                    detach: (_parent, popover) => {
                        popover.unparent();
                    },
                }),
            ),
            attachingOnCommit(
                slot<Gtk.Widget, Gtk.Widget>("children", Gtk.Widget, {
                    accepts: (parent) => isDerivedType(getInstanceType(parent)),
                    attach: insertInOrder,
                    reorder: insertInOrder,
                    detach: (_parent, child) => {
                        child.unparent();
                    },
                }),
            ),
            controllerSlot,
            layoutManagerSlot,
            slot<Gtk.Widget, Gio.ActionGroup>("actionGroups", Gio.ActionGroup, {
                attach: (widget, group, info) => {
                    actionGroupsFor(widget).set(group, actionGroupPrefix(info.props));
                    insertHeldActionGroup(widget, actionGroupPrefix(info.props));
                    actionGroupWidgets.set(group, widget);
                },
                detach: (widget, group, info) => {
                    actionGroupsFor(widget).delete(group);
                    insertHeldActionGroup(widget, actionGroupPrefix(info.props));
                    actionGroupWidgets.delete(group);
                },
            }),
            existingActionGroups,
        ],
    },
    GActionGroup: {
        behaviors: [actionGroupPrefixes],
    },
    GtkBox: {
        behaviors: [boxSlot<Gtk.Box>()],
    },
    GtkListBox: {
        behaviors: [
            rowSlot<Gtk.ListBox, Gtk.ListBoxRow>(Gtk.ListBoxRow, keepingSelectedRow),
            setterSlot<Gtk.ListBox, Gtk.Widget>("placeholder", Gtk.Widget, "setPlaceholder"),
        ],
    },
    GtkFlowBox: {
        behaviors: [
            { init: watchFlowBoxCursor },
            rowSlot<Gtk.FlowBox, Gtk.FlowBoxChild>(Gtk.FlowBoxChild, keepingSelectedChild, removeFlowBoxChild),
        ],
    },
    GtkOverlay: {
        behaviors: [childSetterSlot<Gtk.Overlay>(), overlaySlot("overlay"), overlayChildPosition],
    },
    GtkOverlayLayoutChild: {
        behaviors: [
            value<Gtk.LayoutChild, OverlayChildPositioner | null>(
                "position",
                (layoutChild, position) => {
                    const child = layoutChild.getChildWidget();
                    const overlay = child.getParent();
                    overlayChildPositioners.set(child, position);

                    if (overlay instanceof Gtk.Overlay) {
                        placePositionedChildren(overlay);
                        overlay.queueAllocate();
                    }
                },
                null,
            ),
        ],
    },
    GtkSpinButton: {
        behaviors: [spinOutput],
    },
    GtkSearchBar: {
        behaviors: [
            childSetterSlot(),
            value<Gtk.SearchBar, Gtk.Editable | null>(
                "entry",
                (bar, entry) => {
                    bar.connectEntry(entry);
                },
                null,
            ),
        ],
    },
    GtkEventControllerKey: {
        behaviors: [keyControllerInputMethod, { committed: followClientWidget }],
    },
    GtkShortcutController: {
        behaviors: [controllerShortcuts("children"), controllerShortcuts("shortcuts")],
    },
    GtkCallbackAction: {
        behaviors: [
            {
                create: (props) => Gtk.CallbackAction.new(props.callback as Gtk.ShortcutFunc),
                constructOnly: ["callback"],
            },
        ],
    },
    GtkCustomLayout: {
        behaviors: [
            {
                create: (props) =>
                    Gtk.CustomLayout.new(
                        (props.requestMode as Gtk.CustomRequestModeFunc | null) ?? null,
                        props.measure as Gtk.CustomMeasureFunc,
                        props.allocate as Gtk.CustomAllocateFunc,
                    ),
                constructOnly: ["requestMode", "measure", "allocate"],
            },
        ],
    },
    GtkShortcutTrigger: {
        behaviors: [
            {
                create: (props) => {
                    const accelerator = props.accelerator as string;
                    const trigger = Gtk.ShortcutTrigger.parseString(accelerator);

                    if (trigger === null) {
                        throw new Error(`Invalid shortcut accelerator "${accelerator}"`);
                    }

                    return trigger;
                },
            },
        ],
    },
    GtkTextTagTable: {
        behaviors: [
            attachingOnCommit(
                slot<Gtk.TextTagTable, Gtk.TextTag>("children", Gtk.TextTag, {
                    attach: queueTableTag,
                    reorder: queueTableTag,
                    detach: removeTableTag,
                    arrange: placeTableTags,
                }),
            ),
        ],
    },
    GtkTextChildAnchor: {
        behaviors: [
            {
                create: (props) => {
                    const replacement = props.replacement as string | undefined;

                    if (replacement === undefined) {
                        return Gtk.TextChildAnchor.new();
                    }

                    if (charLength(replacement) !== 1) {
                        throw new RangeError("<GtkTextChildAnchor> `replacement` must be a single character");
                    }

                    return Gtk.TextChildAnchor.newWithReplacement(replacement);
                },
            },
        ],
    },
    GtkMediaFile: {
        behaviors: [
            {
                create: ({ file, inputStream }) => {
                    if (file instanceof Gio.File) {
                        return Gtk.MediaFile.newForFile(file);
                    }

                    return inputStream instanceof Gio.InputStream
                        ? Gtk.MediaFile.newForInputStream(inputStream)
                        : Gtk.MediaFile.new();
                },
                constructOnly: ["file", "inputStream"],
            },
        ],
    },
    GtkSourceView: {
        behaviors: [markAttributes],
    },
    GtkSourceMarkAttributes: {
        behaviors: [markCategory],
    },
    GtkTextView: {
        behaviors: [textViewBufferChild, textViewOverlay, textViewAnchorChildren, { init: realizeUnwrapped }],
    },
    [OVERLAY_CHILD_TYPE]: {
        behaviors: [
            value<OverlayChild, OverlayChild["position"]>("position", (child, position) => {
                child.position = position;
                child.getChildWidget().queueAllocate();
            }),
        ],
    },
    GActionMap: {
        behaviors: [
            slot<Gio.ActionMap, Gio.Action>("actions", Gio.Action, {
                attach: (map, action) => {
                    map.addAction(action);
                },
                detach: (map, action, info) => {
                    const name = action.getName();
                    const other = info.remaining.findLast((held) => held.getName() === name);

                    if (other === undefined) {
                        map.removeAction(name);
                    } else {
                        map.addAction(other);
                    }
                },
            }),
        ],
    },
    GMenu: {
        behaviors: [
            slot<Gio.Menu, Gio.MenuItem>("children", Gio.MenuItem, {
                attach: (menu, item, info) => {
                    insertMenuEntry(menu, info.index, item);
                },
                reorder: (menu, item, info) => {
                    removeEntry(menu, info.previousIndex);
                    insertMenuEntry(menu, info.index, item);
                },
                detach: (menu, _item, info) => {
                    removeEntry(menu, info.index);
                },
            }),
        ],
    },
    GMenuItem: {
        behaviors: [
            value<Gio.MenuItem, string | null>("label", (item, label) => {
                item.setLabel(label);
            }),
            value<Gio.MenuItem, string | null>("action", (item, action) => {
                if (action === null) {
                    item.setActionAndTargetValue(null, null);
                } else {
                    const [, name, target] = Gio.Action.parseDetailedName(action);
                    item.setActionAndTargetValue(name, target);
                }
            }),
            value<Gio.MenuItem, GLib.Variant | null>("target", (item, target) => {
                if (target !== null) {
                    item.setAttributeValue(Gio.MENU_ATTRIBUTE_TARGET, target);
                }
            }),
            ...menuItemAttributes,
            ...menuItemLink("submenu", "setSubmenu"),
            ...menuItemLink("section", "setSection"),
        ],
    },
    GtkColumnView: {
        behaviors: [
            slot<Gtk.ColumnView, Gtk.ColumnViewColumn>("children", Gtk.ColumnViewColumn, {
                attach: (view, column, info) => {
                    view.appendColumn(column);
                    view.insertColumn(info.index, column);
                },
                ...orderingOnce(orderColumns),
                detach: (view, column) => {
                    view.removeColumn(column);
                },
            }),
        ],
    },
    GtkGrid: {
        behaviors: [
            slot<Gtk.Grid, Gtk.Widget>("children", Gtk.Widget, {
                attach: (grid, child, info) => {
                    grid.attach(child, 0, 0, 1, 1);
                    insertInOrder(grid, child, info);
                },
                detach: (grid, child) => {
                    grid.remove(child);
                },
                reorder: insertInOrder,
            }),
        ],
    },
    GtkFixed: {
        behaviors: [
            slot<Gtk.Fixed, Gtk.Widget>("children", Gtk.Widget, {
                attach: (fixed, child, info) => {
                    fixed.put(child, 0, 0);
                    insertInOrder(fixed, child, info);
                },
                detach: (fixed, child) => {
                    fixed.remove(child);
                },
                reorder: insertInOrder,
            }),
        ],
    },
    GtkSizeGroup: {
        behaviors: [
            list<Gtk.SizeGroup, Gtk.Widget>("widgets", {
                add: (group, widget) => {
                    group.addWidget(widget);
                },
                remove: (group, widget) => {
                    group.removeWidget(widget);
                },
            }),
        ],
    },
    GtkConstraintLayout: {
        behaviors: [
            slot<Gtk.ConstraintLayout, Gtk.Constraint>("constraints", Gtk.Constraint, {
                attach: (layout, constraint) => {
                    layout.addConstraint(constraint);
                },
                reorder: () => undefined,
                detach: (layout, constraint, info) => {
                    if (!info.isParentRemoved) {
                        layout.removeConstraint(constraint);
                    }
                },
            }),
            unorderedSlot<Gtk.ConstraintLayout, Gtk.ConstraintGuide>(
                "guides",
                Gtk.ConstraintGuide,
                "addGuide",
                "removeGuide",
            ),
        ],
    },
    GtkStack: {
        behaviors: [methodSlot<Gtk.Stack, Gtk.Widget>("children", Gtk.Widget, "addChild", "remove")],
    },
    GtkNotebook: {
        behaviors: [
            slot<Gtk.Notebook, Gtk.Widget>("children", Gtk.Widget, {
                attach: (notebook, child, info) =>
                    insertShownPage(notebook, info, () => notebook.insertPage(child, null, info.index)),
                ...orderingOnce(orderNotebookPages),
                detach: (notebook, child, info) => {
                    /* TODO: GTK 4.22 reports a removed page at the wrong position, which crashes a list view that
                     * shows the notebook's pages. Remove this check once a GTK release reports the position the page
                     * had and GTKX requires it. https://github.com/gtkx-org/gtkx/issues/2615
                     */
                    if (!info.isParentRemoved) {
                        recordShownPage(notebook, child, info.props);
                        notebook.detachTab(child);
                    }
                },
                resolve: (notebook, child) => notebook.getPage(child),
            }),
            notebookActionWidget("actionStart", Gtk.PackType.START),
            notebookActionWidget("actionEnd", Gtk.PackType.END),
        ],
    },
    GtkNotebookPage: {
        behaviors: [
            value<Gtk.NotebookPage, string | null>("tabLabel", setPageTabLabel, null),
            holdingOneChild(
                slot<Gtk.NotebookPage, Gtk.Widget>("tab", Gtk.Widget, {
                    attach: (page, tab) => {
                        setPageTab(page, tab);
                    },
                    detach: (page, _tab, info) => {
                        setPageTab(page, info.remaining.at(-1) ?? null);
                    },
                }),
            ),
        ],
    },
    GtkAssistant: {
        behaviors: [
            slot<Gtk.Assistant, Gtk.Widget>("children", Gtk.Widget, {
                attach: (assistant, child, info) =>
                    insertShownPage(assistant, info, () => assistant.insertPage(child, info.index)),
                reorder: (assistant, child, info) => {
                    removeAssistantPage(assistant, child);
                    assistant.insertPage(child, info.index);
                },
                detach: (assistant, child, info) => {
                    if (!info.isParentRemoved) {
                        recordShownPage(assistant, child, info.props);
                        removeAssistantPage(assistant, child);
                    }
                },
                resolve: (assistant, child) => assistant.getPage(child),
            }),
        ],
    },
    GtkApplication: {
        behaviors: [
            applicationCreator(Gtk.Application),
            methodSlot<Gtk.Application, Gtk.Window>("children", Gtk.Window, "addWindow", "removeWindow"),
            list<Gtk.Application, ActionAccel>("actionAccels", {
                add: (application, item) => {
                    application.setAccelsForAction(item.detailedActionName, item.accels);
                },
                remove: (application, item) => {
                    application.setAccelsForAction(item.detailedActionName, []);
                },
            }),
            list<Gtk.Application, MainOption>("mainOptions", {
                add: (application, option) => {
                    addMainOption(application, option);
                },
            }),
            value<Gtk.Application, string | null>(
                "optionContextParameterString",
                (application, parameterString) => application.setOptionContextParameterString(parameterString),
                null,
            ),
            value<Gtk.Application, string | null>(
                "optionContextSummary",
                (application, summary) => application.setOptionContextSummary(summary),
                null,
            ),
            value<Gtk.Application, string | null>(
                "optionContextDescription",
                (application, description) => application.setOptionContextDescription(description),
                null,
            ),
        ],
    },
    GtkAboutDialog: {
        behaviors: [
            list<Gtk.AboutDialog, CreditSection>("creditSections", {
                add: (dialog, section) => {
                    dialog.addCreditSection(section.sectionName, section.people);
                },
            }),
        ],
    },
    AdwAboutDialog: {
        behaviors: [
            list<Adw.AboutDialog, AboutDialogLink>("links", {
                add: (dialog, link) => dialog.addLink(link.title, link.url),
            }),
            list<Adw.AboutDialog, AboutDialogSection>("creditSections", {
                add: (dialog, section) => dialog.addCreditSection(section.name ?? null, section.people),
            }),
            list<Adw.AboutDialog, AboutDialogSection>("acknowledgementSections", {
                add: (dialog, section) => dialog.addAcknowledgementSection(section.name ?? null, section.people),
            }),
            list<Adw.AboutDialog, AboutDialogLegalSection>("legalSections", {
                add: (dialog, section) =>
                    dialog.addLegalSection(
                        section.title,
                        section.copyright ?? null,
                        section.licenseType,
                        section.license ?? null,
                    ),
            }),
            list<Adw.AboutDialog, AboutDialogOtherApp>("otherApps", {
                add: (dialog, app) => dialog.addOtherApp(app.appid, app.name, app.summary),
            }),
        ],
    },
    AdwTabBar: {
        behaviors: [tabExtraDropTarget],
    },
    AdwTabOverview: {
        behaviors: [childSetterSlot<Adw.TabOverview>(), tabExtraDropTarget],
    },
    AdwTabPage: {
        behaviors: [
            value<Adw.TabPage, boolean>(
                "pinned",
                (page, isPinned) => tabViewParent(page.getChild())?.setPagePinned(page, isPinned),
                false,
            ),
            value<Adw.TabPage, boolean>("selected", (page, isSelected) => {
                if (isSelected) {
                    tabViewParent(page.getChild())?.setSelectedPage(page);
                }
            }),
        ],
    },
    GtkScale: {
        behaviors: [
            list<Gtk.Scale, ScaleMark>("marks", {
                add: (scale, mark) => {
                    scale.addMark(mark.value ?? 0, mark.position, mark.markup ?? null);
                    placeMarksInRange(scale);
                },
                clear: (scale) => {
                    scale.clearMarks();
                },
            }),
            value<Gtk.Scale, Gtk.ScaleFormatValueFunc | null>(
                "formatValueFunc",
                (scale, format) => {
                    scale.setFormatValueFunc(format);
                },
                null,
            ),
        ],
    },
    GtkCalendar: {
        behaviors: [
            list<Gtk.Calendar, number>("markedDays", {
                add: (calendar, day) => {
                    calendar.markDay(day);
                },
                clear: (calendar) => {
                    calendar.clearMarks();
                },
            }),
        ],
    },
    GtkLevelBar: {
        behaviors: [
            list<Gtk.LevelBar, LevelBarOffset>("offsets", {
                add: (bar, offset) => {
                    bar.addOffsetValue(offset.name, offset.value ?? 0);
                },
                remove: removeLevelOffset,
            }),
        ],
    },
    GtkDropTarget: {
        behaviors: [
            value<Gtk.DropTarget, GObject.Type[]>("types", (target, types) => {
                target.setGtypes(types);
            }),
        ],
    },
    GtkDrawingArea: {
        behaviors: [
            value<Gtk.DrawingArea, Gtk.DrawingAreaDrawFunc | null>(
                "drawFunc",
                (area, draw) => {
                    area.setDrawFunc(draw);
                    area.queueDraw();
                },
                null,
            ),
        ],
    },
    GtkCustomFilter: {
        behaviors: [
            value<Gtk.CustomFilter, Gtk.CustomFilterFunc | null>(
                "filterFunc",
                (filter, match) => {
                    filter.setFilterFunc(match);
                },
                null,
            ),
        ],
    },
    GtkCustomSorter: {
        behaviors: [
            value<Gtk.CustomSorter, Parameters<Gtk.CustomSorter["setSortFunc"]>[0]>(
                "sortFunc",
                (sorter, compare) => {
                    sorter.setSortFunc(compare);
                },
                null,
            ),
        ],
    },
    GtkMultiFilter: {
        behaviors: [
            slot<Gtk.MultiFilter, Gtk.Filter>("children", Gtk.Filter, {
                attach: (multi, filter) => {
                    multi.append(filter);
                },
                detach: (multi, filter) => {
                    multi.remove(findPosition(multi, filter));
                },
            }),
        ],
    },
    GtkMultiSorter: {
        behaviors: [
            slot<Gtk.MultiSorter, Gtk.Sorter>("children", Gtk.Sorter, {
                attach: (multi, sorter) => {
                    multi.append(sorter);
                },
                detach: (multi, sorter) => {
                    multi.remove(findPosition(multi, sorter));
                },
            }),
        ],
    },
    GtkTreeListModel: {
        behaviors: [
            {
                create: ({ model, createFunc, passthrough = false, autoexpand = false }) =>
                    model instanceof Gio.ListModel
                        ? Gtk.TreeListModel.new(
                              model,
                              passthrough as boolean,
                              autoexpand as boolean,
                              createFunc as Gtk.TreeListModelCreateModelFunc,
                          )
                        : new Gtk.TreeListModel({ passthrough: passthrough as boolean }),
                constructOnly: ["model", "createFunc"],
            },
        ],
    },
    GListStore: {
        behaviors: [
            slot<Gio.ListStore, GObject.Object>("children", GObject.Object, {
                attach: insertStoreItem,
                reorder: (store, item, info) => {
                    removeStoreItem(store, item);
                    insertStoreItem(store, item, info);
                },
                detach: removeStoreItem,
                arrange: applyStoreEdits,
            }),
        ],
    },
    GtkGLArea: {
        behaviors: [glAreaRender],
    },
    GtkDragSource: {
        behaviors: [
            value<Gtk.DragSource, DragSourceIcon | null>("icon", (source, icon) => {
                source.setIcon(icon?.paintable ?? null, icon?.hotX ?? 0, icon?.hotY ?? 0);
            }),
        ],
    },
    GtkEditable: {
        behaviors: [controlledText],
    },
    AdwApplication: {
        behaviors: [applicationCreator(Adw.Application)],
    },
    AdwSidebar: {
        behaviors: [sidebarSections, sidebarDropTarget],
    },
    AdwSidebarSection: {
        behaviors: [sidebarItems],
    },
    AdwLayoutSlot: {
        behaviors: [layoutSlotContent],
    },
    AdwMultiLayoutView: {
        behaviors: [multiLayoutLayouts("children"), multiLayoutLayouts("layouts"), multiLayoutSlots],
    },
    AdwClampScrollable: {
        behaviors: [
            setterSlot<Adw.ClampScrollable, Gtk.Scrollable & Gtk.Widget>("children", scrollableWidget, "setChild"),
            scrollableChildProp,
        ],
    },
    ...forTypes(CONTENT_SETTER_TYPES, {
        behaviors: [contentSetter],
    }),
    AdwDialog: {
        behaviors: [
            ...contentReplacingChild<Adw.Dialog>("child", (dialog, child) => {
                dialog.setChild(child);
            }),
            childSetter,
            breakpoints,
            commitCallback,
        ],
    },
    AdwBin: {
        behaviors: [childSetter, commitCallback],
    },
    AdwNavigationPage: {
        behaviors: [childSetter, commitCallback],
    },
    AdwApplicationWindow: {
        behaviors: [contentSetter, breakpoints],
    },
    AdwWindow: {
        behaviors: [
            ...contentReplacingChild<Adw.Window>("content", (window, child) => {
                window.setContent(child);
            }),
            contentSetter,
            breakpoints,
        ],
    },
    AdwBreakpointBin: {
        behaviors: [
            childSetter,
            methodSlot<Adw.BreakpointBin, Adw.Breakpoint>(
                "breakpoints",
                Adw.Breakpoint,
                "addBreakpoint",
                "removeBreakpoint",
            ),
        ],
    },
    AdwActionRow: {
        behaviors: [...prefixSuffix, suffixChildren],
    },
    AdwEntryRow: {
        behaviors: [...prefixSuffix, suffixChildren],
    },
    AdwExpanderRow: {
        behaviors: [...prefixSuffix, expanderRows],
    },
    AdwSpinRow: {
        behaviors: [spinOutput],
    },
    AdwNavigationSplitView: {
        behaviors: [contentSetterSlot<Adw.NavigationSplitView, Adw.NavigationPage>(Adw.NavigationPage)],
    },
    AdwWrapBox: {
        behaviors: [boxSlot<Adw.WrapBox>()],
    },
    AdwCarousel: {
        behaviors: [
            slot<Adw.Carousel, Gtk.Widget>("children", Gtk.Widget, {
                attach: (carousel, child, info) => {
                    keepShownPage(carousel);
                    carousel.insert(child, info.index);
                },
                detach: (carousel, child) => {
                    keepShownPage(carousel);
                    carousel.remove(child);
                },
                reorder: (carousel, child, info) => {
                    keepShownPage(carousel);
                    carousel.reorder(child, info.index);
                },
            }),
        ],
    },
    AdwPreferencesPage: {
        behaviors: [
            indexedSlot<Adw.PreferencesPage, Adw.PreferencesGroup>(
                "children",
                Adw.PreferencesGroup,
                (_page, group, move) => {
                    keepingFocus([group], move);
                },
            ),
        ],
    },
    AdwToast: {
        behaviors: [
            replacing(["title"], setterSlot<Adw.Toast, Gtk.Widget>("customTitle", Gtk.Widget, "setCustomTitle")),
        ],
    },
    AdwToastOverlay: {
        behaviors: [childSetterSlot(), toasts],
    },
    AdwPreferencesDialog: {
        behaviors: [preferencesPages, subpages, toasts],
    },
    AdwPreferencesWindow: {
        behaviors: [preferencesPages, subpages, toasts],
    },
    AdwPreferencesGroup: {
        behaviors: [methodSlot<Adw.PreferencesGroup, Gtk.Widget>("children", Gtk.Widget, "add", "remove")],
    },
    AdwTabView: {
        behaviors: [
            slot<Adw.TabView, Gtk.Widget>("children", Gtk.Widget, {
                attach: attachTabPage,
                ...orderingOnce(orderTabPages),
                detach: (view, child, info) => {
                    const owner = tabViewParent(child);
                    const isClosed = owner === null || (info.isParentRemoved && owner === view);

                    if (info.adopted instanceof Adw.TabPage && !isClosed) {
                        closeTabPage(owner, info.adopted, info.props);
                    }
                },
                resolve: (_view, child) => tabViewParent(child)?.getPage(child) ?? null,
            }),
        ],
    },
    AdwNavigationView: {
        behaviors: [
            slot<Adw.NavigationView, Adw.NavigationPage>("children", Adw.NavigationPage, {
                attach: addNavigationPage,
                detach: removeNavigationPage,
            }),
        ],
    },
    AdwViewStack: {
        behaviors: [
            appending(
                slot<Adw.ViewStack, Gtk.Widget>("children", Gtk.Widget, {
                    attach: addViewStackPage,
                    detach: removeViewStackPage,
                }),
            ),
        ],
    },
    AdwInlineViewSwitcher: {
        behaviors: [{ init: watchDroppedTabs }],
    },
    AdwToolbarView: {
        behaviors: [
            contentSetterSlot<Adw.ToolbarView>(Gtk.Widget),
            methodSlot<Adw.ToolbarView, Gtk.Widget>("top", Gtk.Widget, "addTopBar", "remove"),
            methodSlot<Adw.ToolbarView, Gtk.Widget>("bottom", Gtk.Widget, "addBottomBar", "remove"),
        ],
    },
    AdwHeaderBar: {
        behaviors: barPacking,
    },
    AdwShortcutsDialog: {
        behaviors: [
            shortcutsSlot<Adw.ShortcutsDialog, Adw.ShortcutsSection>(
                ADW_SHORTCUTS,
                Adw.ShortcutsSection,
                (dialog, section) => dialog.add(section),
            ),
        ],
    },
    AdwShortcutsSection: {
        behaviors: [
            shortcutsSlot<Adw.ShortcutsSection, Adw.ShortcutsItem>(ADW_SHORTCUTS, Adw.ShortcutsItem, (section, item) =>
                section.add(item),
            ),
        ],
    },
    AdwToggleGroup: {
        behaviors: [toggles],
    },
    AdwMessageDialog: {
        behaviors: [extraChild],
    },
    AdwAlertDialog: {
        behaviors: [
            extraChild,
            keyedList<Adw.AlertDialog, AlertDialogResponse>("responses", {
                key: (response) => response.id,
                add: (dialog, response) => {
                    dialog.addResponse(response.id, response.label);
                    applyResponseState(dialog, response);
                },
                update: (dialog, response) => {
                    dialog.setResponseLabel(response.id, response.label);
                    applyResponseState(dialog, response);
                },
                remove: (dialog, response) => {
                    dialog.removeResponse(response.id);
                },
            }),
        ],
    },
};

const warnStaleOpenProp = <P extends Gtk.Widget>(
    prop: string,
    signal: string,
    isOpen: (object: P) => boolean,
    advice: string,
): ElementBehavior<P> => {
    const rendered: WeakMap<P, boolean> = new WeakMap();

    const check = (object: P): string | null =>
        rendered.get(object) === true && !isOpen(object) && object.getParent() !== null
            ? `${describeElement(object, {})} was dismissed by the user while the app still passes ${prop}={true}. ${advice}`
            : null;

    return {
        update: (object, _prev, next) => {
            if (!rendered.has(object)) {
                watchDismissal(object, signal, `${getTypeName(object)}:${prop}`, () => check(object));
            }

            rendered.set(object, next[prop] === true);

            return undefined;
        },
    };
};

const DISMISSAL_BEHAVIORS: Record<string, ElementConfig<never>> = {
    GtkPopover: {
        behaviors: [
            warnStaleOpenProp<Gtk.Popover>(
                "visible",
                "closed",
                (popover) => popover.getVisible(),
                "Set it to false from onClosed.",
            ),
        ],
    },
    GtkMenuButton: {
        behaviors: [
            warnStaleOpenProp<Gtk.MenuButton>(
                "active",
                "notify::active",
                (button) => button.getActive(),
                "Set it to false from onNotifyActive.",
            ),
        ],
    },
};

const addMainOption = (application: Gtk.Application, option: MainOption): void => {
    application.addMainOption(
        option.longName,
        option.shortName?.codePointAt(0) ?? 0,
        option.flags ?? GLib.OptionFlags.NONE,
        option.arg ?? GLib.OptionArg.NONE,
        option.description,
        option.argDescription ?? null,
    );
};

function findLayoutView(layoutSlot: Adw.LayoutSlot): Adw.MultiLayoutView | null {
    const view = layoutSlot.getRoot() === null ? null : layoutSlot.getAncestor(getClassType(Adw.MultiLayoutView));

    return view instanceof Adw.MultiLayoutView ? view : null;
}

function holdLayoutSlots(view: Adw.MultiLayoutView, layout: Adw.Layout | null): Gio.ListStore {
    const slots = new Gio.ListStore({ itemType: Adw.LayoutSlot });
    keepWrapper(view);
    setObjectData(getHandle(view), "gtkx-layout-slots", getHandle(slots), unref);
    shownLayouts.set(view, { layout, slots });

    return slots;
}

function recordLayoutSlot(view: Adw.MultiLayoutView, layoutSlot: Adw.LayoutSlot): void {
    const layout = view.getLayout();
    const shown = shownLayouts.get(view);
    const slots = shown?.layout === layout ? shown.slots : holdLayoutSlots(view, layout);

    if (!slots.find(layoutSlot)[0]) {
        slots.append(layoutSlot);
    }
}

function keepingDefaultWidget(root: Gtk.Root | null, rebuild: () => void): void {
    const window = root instanceof Gtk.Window ? root : null;
    const defaultWidget = window?.getDefaultWidget() ?? null;
    window?.setDefaultWidget(null);
    rebuild();
    window?.setDefaultWidget(defaultWidget);
}

/**
 * TODO: libadwaita 1.9 looks for the slots of a layout only when it shows the layout, and uses the ones it found until
 * it shows a layout again. A slot added in between has no child, so GTKX shows its layout again, and keeps the slots
 * that the view uses. Remove this and `shownLayouts` once a libadwaita release follows the slots of the shown layout
 * and GTKX requires it.
 * https://gitlab.gnome.org/GNOME/libadwaita/-/blob/1.9.4/src/adw-multi-layout-view.c#L684
 * https://github.com/gtkx-org/gtkx/issues/4162
 */
function fillLayoutSlot(layoutSlot: Adw.LayoutSlot): void {
    const view = findLayoutView(layoutSlot);
    const layout = view?.getLayout() ?? null;
    const child = view?.getChild(layoutSlot.getSlotId()) ?? null;

    if (view === null || layout === null || child === null || child.getRoot() !== null) {
        return;
    }

    applyMutation(() => {
        keepingDefaultWidget(view.getRoot(), () => {
            keepingFocus([view], () => {
                view.setLayout(new Adw.Layout({ content: new Adw.Bin() }));
                shownLayouts.delete(view);
                view.setLayout(layout);
            });
        });
    });
}

function getSlotId(name: string): string | null {
    if (name.length <= SLOT_SUFFIX.length || !name.endsWith(SLOT_SUFFIX)) {
        return null;
    }

    return name.slice(0, -SLOT_SUFFIX.length);
}

registerElements(BUILTIN_ELEMENTS);
registerElements(BUILTIN_BEHAVIORS);

if (process.env.NODE_ENV !== "production") {
    registerElements(DISMISSAL_BEHAVIORS);
}

export { orderColumns };
