import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type {
    ActionAccel,
    AlertDialogResponse,
    AboutDialogLink,
    AboutDialogSection,
    AboutDialogLegalSection,
    AboutDialogOtherApp,
    CreditSection,
    DragSourceIcon,
    LevelBarOffset,
    MainOption,
    OverlayChildPosition,
    OverlaySize,
    ScaleMark,
    TabExtraDropTarget,
} from "./prop-types.js";
import {
    BUILTIN_ELEMENTS,
    CONTENT_SETTER_TYPES,
    MENU_ITEM_ATTRIBUTES,
    SINGLE_CHILD_TYPES,
} from "@gtkx/config/elements";
import { getInstanceType, onceSignal, type SignalHandlerId, typeFromName, typeIsA } from "@gtkx/runtime";
import { findNativeSignalHandler, getHandle, isDerivedType } from "@gtkx/runtime/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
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
    replacing,
    rowHooks,
    rowSlot,
    setterSlot,
    type SlotPlaceInfo,
    slot,
    unorderedSlot,
    value,
} from "./reconciler/behaviors.js";
import {
    type ElementBehavior,
    type ElementConfig,
    type PlaceInfo,
    type Props,
    forTypes,
    registerElements,
} from "./reconciler/registry.js";
import { focusWithin, keepingFocus, watchHiddenFocus } from "./reconciler/focus.js";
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
import { addNavigationPage, removeNavigationPage } from "./reconciler/removed-pages.js";
import { applyMutation, applyWrite, isApplyingWrite } from "./reconciler/signals.js";
import { type PreferencesHost, recordSubpages, reorderSubpages } from "./reconciler/subpages.js";
import { charLength } from "./reconciler/text.js";
import { afterLayout } from "./utils/after-layout.js";
import { formerIndices, getCarouselPages, shownPages } from "./utils/carousel.js";
import { describeElement, getTypeName, warnDismissal, watchDismissal } from "./utils/dismissal.js";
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

const isPlainWindow = (window: Gtk.Window): boolean => !(window instanceof Gtk.ShortcutsWindow);

const SLOT_SUFFIX = "Slot";
const log: Logger = createLogger("react");
const bufferChildDeprecation = { hasWarned: false };
const childSetter = childSetterSlot<AdwChildSetter>();
const contentSetter = contentSetterSlot<AdwContentSetter>(Gtk.Widget);

const addBreakpointsFrom = (host: BreakpointHost, _breakpoint: Adw.Breakpoint, info: PlaceInfo): void => {
    for (const breakpoint of info.children.slice(info.index)) {
        if (breakpoint instanceof Adw.Breakpoint) {
            host.addBreakpoint(breakpoint);
        }
    }
};

/**
 * A slot for a breakpoint of a window or dialog, which libadwaita can only add. A breakpoint added or moved before
 * others is added again with them, so a later one keeps priority, and a removed one loses its condition, so libadwaita
 * unapplies it and matches it no more, until it is added again.
 */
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

const menuButtonChildren: WeakMap<Gtk.MenuButton, Gtk.Widget> = new WeakMap();

/**
 * TODO: GTK 4.22 leaves a menu button's child inside the container it built for that child when another child, a
 * label or an icon name replaces it, until the container is finalized, which a JavaScript wrapper of the container
 * delays. Remove once a GTK release unparents the child itself and GTKX requires it.
 * https://gitlab.gnome.org/GNOME/gtk/-/blob/4.22.5/gtk/gtkmenubutton.c#L1493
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

type ShortcutsLibrary = {
    name: string;
    keyAdvice: string;
    refuse: (error: Error) => void;
};

/** GTK's shortcuts window, whose elements throw on a change GTK cannot make. */
const GTK_SHORTCUTS: ShortcutsLibrary = {
    name: "GTK",
    keyAdvice: "the shortcuts window, or the outermost shortcuts element, a key that changes with its content",
    refuse: (error) => {
        throw error;
    },
};

/**
 * libadwaita's shortcuts dialog, whose elements throw on a change libadwaita cannot make under
 * `future.v3ChildPlacementErrors`, and log a warning in development otherwise.
 */
const ADW_SHORTCUTS: ShortcutsLibrary = {
    name: "libadwaita",
    keyAdvice: "the shortcuts dialog a key that changes with its sections and items",
    refuse: reportUnsupportedPlacement,
};

/**
 * A slot for the children of a shortcuts element that `add` appends. Its library has no way to remove or move one, so
 * the slot gives the library's `refuse` an error when a child is added before another, moved, or removed while its
 * parent stays. A change that `refuse` lets through leaves the children the library holds as they are, an added one
 * last.
 */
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

/**
 * Widgets that build their own content, which the child setter they inherit replaces, by GLib type name. Subtypes
 * inherit an entry.
 */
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

const buildsOwnContent = (object: GObject.Object): boolean =>
    CONTENT_BUILDING_TYPES.some((name) => typeIsA(getInstanceType(object), typeFromName(name)));

type ShowContent<P extends Gtk.Widget> = (parent: P, child: Gtk.Widget | null) => void;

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
    holdingOneChild(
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

/**
 * Behaviors for the widget prop `prop` of a widget that builds its own content, given an element or a widget. Its
 * library shows the widget in place of that content, as `show` does, so they report it as a place its library does not
 * support.
 */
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

/**
 * Behaviors for a child, and for the widget prop `prop` its children fill, of a widget that builds its own content. Its
 * library shows either in place of that content, as `show` does, so they report it as a place its library does not
 * support.
 */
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

/** The element of a subpage opens and closes it; the slot keeps the stack in JSX order. */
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

const extraChild = setterSlot<Adw.AlertDialog | Adw.MessageDialog, Gtk.Widget>("children", Gtk.Widget, "setExtraChild");
const applyResponseState = (dialog: Adw.AlertDialog, response: AlertDialogResponse): void => {
    dialog.setResponseAppearance(response.id, response.appearance ?? Adw.ResponseAppearance.DEFAULT);
    dialog.setResponseEnabled(response.id, response.isEnabled ?? true);
};

/** Runs `move`, which moves items of `sidebar`, and selects its item again: a sidebar selects another one it still has. */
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

const inactiveToggles: WeakSet<Adw.Toggle> = new WeakSet();

/**
 * A slot for the toggles of a group, which makes a toggle it is given active when no other is. A toggle that was not
 * active when it left the group stays inactive when it returns.
 */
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

/**
 * Runs `move` and selects `row` again when it is the selected row. A list forgets its selected row when it removes it,
 * but the row stays marked as selected, and `selectRow` does nothing for such a row.
 */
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

/**
 * Runs `move` and selects `child` again when it is the only selected one, as {@link keepingSelectedRow} does. When
 * several are selected, the flow box does not tell which one the focus enters at, and they all stay selected.
 */
const keepingSelectedChild = (flow: Gtk.FlowBox, child: Gtk.FlowBoxChild, move: () => void): void => {
    const [selected, ...others] = flow.getSelectedChildren();
    const isSelected = selected === child && others.length === 0;

    if (isSelected) {
        flow.unselectChild(child);
    }

    move();

    if (isSelected) {
        flow.selectChild(child);
    }
};

const isWidget = childMatcher(Gtk.Widget);
const TEXT_CHILD_ANCHOR_PROP = "textChildAnchor";
const ACTION_GROUP_PREFIX_PROP = "prefix";
const tabExtraDropTarget = value<Adw.TabBar | Adw.TabOverview, TabExtraDropTarget | null>(
    "extraDropTarget",
    (tabs, target) => tabs.setupExtraDropTarget(target?.actions ?? 0, target?.types ?? null),
    null,
);

/**
 * GTK 4.22 updates the label widget's mnemonic mode without refreshing the check button's
 * accessible label. Reassigning the existing label refreshes that native accessibility property.
 * https://github.com/GNOME/gtk/blob/4.22.4/gtk/gtkcheckbutton.c#L1161
 */
const checkButtonUnderline = value<Gtk.CheckButton, boolean>(
    "useUnderline",
    (button, useUnderline) => {
        button.setUseUnderline(useUnderline);
        const label = button.getLabel();
        if (label !== null) {
            applyWrite("label", () => button.setLabel(label));
        }
    },
    false,
);

/**
 * Writes a switch's `state` apart from its `active`, each of which GTK gives the value of the other. While the element
 * passes `state`, a handler that returns whether GTKX is writing stops `state-set` whenever GTKX writes `active`, since
 * the element's own handler doesn't run then and GTK would copy the value. Without `state`, it follows `active`.
 */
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
            const active = self.getActive();
            self.setState(state === undefined ? active : (state as boolean));
            self.setActive(active);
        });

        return ["state"];
    },
};

const inputMethodClients: WeakMap<Gtk.IMContext, () => void> = new WeakMap();
const placedInputMethods: WeakMap<Gtk.EventControllerKey, Gtk.IMContext> = new WeakMap();

/**
 * Takes `im` off the controller, which resets it, before it takes the client widget: a `GtkSource.VimIMContext` must
 * keep the widget while its command bar is open, and logs a critical when it is reset without one.
 */
const unsetInputMethod = (controller: Gtk.EventControllerKey, im: Gtk.IMContext): void => {
    controller.setImContext(null);
    im.setClientWidget(null);
};

const followClientWidget = (controller: Gtk.EventControllerKey): void => {
    const im = placedInputMethods.get(controller);
    const widget = controller.getWidget();

    if (im === undefined || widget === null || inputMethodClients.has(im)) {
        return;
    }

    const setInputMethod = (): void => {
        im.setClientWidget(widget);
        controller.setImContext(im);
    };
    const handlers = [
        widget.connect("realize", setInputMethod),
        widget.connect("unrealize", () => {
            unsetInputMethod(controller, im);
        }),
    ];

    if (widget.getRealized()) {
        setInputMethod();
    }

    inputMethodClients.set(im, () => {
        for (const handler of handlers) {
            widget.disconnect(handler);
        }

        unsetInputMethod(controller, im);
    });
};

/**
 * Sets the controller's input method, and once React has placed the controller in its widget, makes that widget the
 * input method's client while it is realized, as GTK's own text widgets do.
 */
const keyControllerInputMethod = holdingOneChild(
    slot<Gtk.EventControllerKey, Gtk.IMContext>("children", Gtk.IMContext, {
        attach: (controller, im) => {
            controller.setImContext(im);
            placedInputMethods.set(controller, im);
        },
        detach: (controller, im, info) => {
            inputMethodClients.get(im)?.();
            inputMethodClients.delete(im);
            placedInputMethods.delete(controller);
            controller.setImContext(info.remaining.at(-1) ?? null);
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

/** The props of the page elements that gave up the page their container showed, which it shows again with a new child. */
const selectedReplacedPages: WeakSet<Props> = new WeakSet();

type PagedContainer = Gtk.Notebook | Gtk.Assistant;

/** Inserts a page for `child` with `insert`, and shows it when it replaces the page that `container` showed. */
const insertShownPage = (container: PagedContainer, info: PlaceInfo, insert: () => number): number => {
    const position = insert();

    if (selectedReplacedPages.delete(info.props)) {
        container.setCurrentPage(position);
    }

    return position;
};

/** Records whether `container` shows the page of `child`, which is about to go, for {@link insertShownPage}. */
const recordShownPage = (container: PagedContainer, child: Gtk.Widget, props: Props): void => {
    if (container.getNthPage(container.getCurrentPage()) === child) {
        selectedReplacedPages.add(props);
    }
};

const renderedTabPages: WeakSet<Adw.TabPage> = new WeakSet();
const watchedTabViews: WeakSet<Adw.TabView> = new WeakSet();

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
                GObject.signalLookup("close-page", Adw.TabView),
                0,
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

/**
 * Closes `page`, whose element has `props`, and takes its child out of the bin that the closed page keeps it in, so that
 * another page can hold the child.
 */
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

const reorderTabPages = (view: Adw.TabView, children: readonly GObject.Object[]): void => {
    const pages = children
        .filter((child): child is Gtk.Widget => child instanceof Gtk.Widget && tabViewParent(child) === view)
        .map((child) => view.getPage(child));
    const ordered = [...pages.filter((page) => page.getPinned()), ...pages.filter((page) => !page.getPinned())];
    const known = new Set(pages);
    const positions = Array.from({ length: view.getNPages() }, (_, index) => index).filter((index) =>
        known.has(view.getNthPage(index)),
    );

    for (const [index, position] of positions.entries()) {
        const page = ordered[index];
        if (page !== undefined && view.getPagePosition(page) !== position) {
            view.reorderPage(page, position);
        }
    }
};

// GTK 4.22 places the header and cells of a column moved to a later position, or inserted before others, one
// widget too far, so their focus and accessible order disagree with the column order. Moving a column to an
// earlier position orders them correctly, so columns are only appended or moved toward the start.
const orderColumns = (view: Gtk.ColumnView, children: readonly GObject.Object[]): void => {
    const columns = view.getColumns();

    for (const [index, child] of children.entries()) {
        if (child instanceof Gtk.ColumnViewColumn && columns.getItem(index) !== child) {
            view.insertColumn(index, child);
        }
    }
};

/**
 * Adds `child` with the title its `<AdwViewStackPage>` gives it, if any, because an `AdwInlineViewSwitcher` reads the
 * title as soon as the page is added.
 */
const addViewStackPage = (stack: Adw.ViewStack, child: Gtk.Widget, info: SlotPlaceInfo): Adw.ViewStackPage => {
    const title = info.typeName === "AdwViewStackPage" ? info.props.title : null;

    return typeof title === "string" ? stack.addTitled(child, null, title) : stack.add(child);
};

/**
 * libadwaita goes on using a page removed while it fades out, which crashes the app, but not a page that is hidden
 * first. Hiding the visible page would report that the stack shows no page, so that one is only removed.
 * https://gitlab.gnome.org/GNOME/libadwaita/-/issues/1163
 */
const removeViewStackPage = (stack: Adw.ViewStack, child: Gtk.Widget): void => {
    if (stack.getVisibleChild() !== child) {
        stack.getPage(child).setVisible(false);
    }

    stack.remove(child);
};

const watchedSwitchers: WeakSet<Adw.InlineViewSwitcher> = new WeakSet();

/**
 * Takes the content from `tab`, which its switcher dropped. A drag that is over the tab then leaves it, which stops the
 * timer that opens the page of the tab: libadwaita stops it only when it frees the toggle, and the JavaScript object
 * of the toggle holds that until it is garbage-collected.
 */
const emptyDroppedTab = (tab: Adw.Toggle): void => {
    const controller = tab.getChild()?.observeControllers().getItem(0);

    if (controller instanceof Gtk.DropControllerMotion) {
        controller.emit("leave");
    }

    tab.setChild(null);
};

/**
 * Takes the content from the tabs of `switcher` whenever it drops them, which it does with all of them before it builds
 * them again for a change of its pages or its stack.
 *
 * TODO: libadwaita 1.9 never frees the child of a toggle, which is the label and icon of a tab of the switcher. Remove
 * once a libadwaita release frees it and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2771
 */
const watchDroppedTabs = (switcher: Adw.InlineViewSwitcher): void => {
    const group = switcher.getFirstChild();

    if (watchedSwitchers.has(switcher) || !(group instanceof Adw.ToggleGroup)) {
        return;
    }

    watchedSwitchers.add(switcher);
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

const switcherTabs: ElementBehavior<Adw.InlineViewSwitcher> = {
    update: (switcher) => {
        watchDroppedTabs(switcher);

        return undefined;
    },
};

const distanceFromCenter = (carousel: Adw.Carousel, page: Gtk.Widget): number => {
    const [, bounds] = page.computeBounds(carousel);
    const center = bounds.getCenter();

    return Math.hypot(center.x - carousel.getWidth() / 2, center.y - carousel.getHeight() / 2);
};

/**
 * The page `carousel` came to rest on, or the one it showed when it was last laid out if it has not scrolled to a page
 * it still has. Its position does not name that page once its pages change.
 */
const findShownPage = (carousel: Adw.Carousel): Gtk.Widget | undefined => {
    const page = shownPages.get(carousel);

    return page?.getParent() === carousel
        ? page
        : getCarouselPages(carousel)
              .toSorted((first, second) => distanceFromCenter(carousel, first) - distanceFromCenter(carousel, second))
              .at(0);
};

/**
 * Calls `onScroll` if `carousel` scrolls before its next layout. A running scroll moves the carousel in the update phase
 * of each frame, while a change of its pages moves it in the layout phase that follows.
 */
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

const scrollableWidget = {
    [Symbol.hasInstance]: (value: unknown): value is Gtk.Scrollable & Gtk.Widget =>
        value instanceof Gtk.Scrollable && value instanceof Gtk.Widget,
};

const refuseUnscrollableChild = (clamp: GObject.Object, child: unknown): void => {
    if (child instanceof Gtk.Widget && !(child instanceof scrollableWidget)) {
        throw new Error(
            `<${getTypeName(child)}> cannot be passed as child: <${getTypeName(clamp)}> takes only GtkScrollable ` +
                "widgets as child.",
        );
    }
};

/**
 * Refuses a widget that is not `GtkScrollable` as the `child` prop of an `AdwClampScrollable`, given as an element or a
 * widget, as the slot for its children does: libadwaita binds the scrolling properties of its child.
 */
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

/**
 * The slots of a multi-layout view, named by the prop that fills them.
 *
 * TODO: libadwaita 1.9 can replace the child of a slot but not remove it, so an empty widget takes the place of a
 * removed child. Remove the child itself once a libadwaita release that GTKX requires can do that.
 * https://github.com/gtkx-org/gtkx/issues/2914
 */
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
};

const overlayAllocators: WeakMap<Gtk.Overlay, () => void> = new WeakMap();

const overlayAllocator = (overlay: Gtk.Overlay): (() => void) =>
    overlayAllocators.getOrInsertComputed(overlay, () => () => {
        overlay.queueAllocate();
    });

/**
 * A slot for the overlay children of an overlay.
 *
 * TODO: GTK 4.22 allocates only the child when its alignment changes, while the overlay places the child by that
 * alignment, so the child stays where it was. Remove the handlers once a GTK release allocates the overlay too and
 * GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2576
 */
const overlaySlot = (name: string) =>
    slot<Gtk.Overlay, Gtk.Widget>(name, Gtk.Widget, {
        attach: (overlay, child, info) => {
            const allocate = overlayAllocator(overlay);
            overlay.addOverlay(child);
            insertInOrder(overlay, child, info);
            child.on("notify::halign", allocate).on("notify::valign", allocate);
        },
        detach: (overlay, child) => {
            const allocate = overlayAllocator(overlay);
            child.off("notify::halign", allocate).off("notify::valign", allocate);
            overlay.removeOverlay(child);
        },
        reorder: insertInOrder,
    });

const shownReplacedLayouts: WeakSet<Props> = new WeakSet();

const multiLayoutLayouts = slot<Adw.MultiLayoutView, Gtk.Widget>("layouts", Gtk.Widget, {
    attach: (view, content, info) => {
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

const menuAttributeValue = (value: string | boolean | null): GLib.Variant | null =>
    value === null || value === false ? null : GLib.Variant.newString(String(value));

const menuItemAttributes = Object.entries(MENU_ITEM_ATTRIBUTES).map(([prop, attribute]) =>
    value<Gio.MenuItem, string | boolean | null>(prop, (item, next) => {
        item.setAttributeValue(attribute, menuAttributeValue(next));
    }),
);

/** A link of a menu item, which takes its model from an element or as the value of the prop. */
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

type CustomChildHost = Gtk.PopoverMenu | Gtk.PopoverMenuBar | Gtk.MenuButton;

type CustomChildren = {
    ids: Map<Gtk.Widget, string>;
    connections: [GObject.Object, SignalHandlerId][];
    models: Set<Gio.MenuModel>;
    isSyncing: boolean;
};

const customChildren: WeakMap<CustomChildHost, CustomChildren> = new WeakMap();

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

/** With `isBar`, `model` holds entries of a menu bar, whose menus GTK has to add before a custom child can go in one. */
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

const isCustomChildHost = (object: GObject.Object | null): object is CustomChildHost =>
    object instanceof Gtk.PopoverMenu || object instanceof Gtk.PopoverMenuBar || object instanceof Gtk.MenuButton;

/** Removes the entry at `index` of the rendered `menu`, and gives a menu that it empties its custom children again. */
const removeEntry = (menu: Gio.Menu, index: number): void => {
    const menuHost = findMenuHost(menu);
    const { host } = menuHost;
    removeMenuEntry(menu, index, menuHost, hasCustomItem(menu, index, 1));
    const state = isCustomChildHost(host) ? customChildren.get(host) : undefined;

    if (isCustomChildHost(host) && state !== undefined) {
        didQueueRefill(host, () => {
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
            if (!isParentRemoved) {
                placeLayoutManager(widget, remaining.at(-1));
            }
        },
    }),
);

const presentedPopovers: WeakSet<Gtk.Popover> = new WeakSet();

/**
 * Presents `popover` each time the window or popover around it is laid out while it is open, which gives it the size
 * and place its content and its parent need. GTK leaves this to the parent of a popover: a layout manager does it for
 * every popover of its widget, while a widget that allocates its own children, such as an entry, a label or a text
 * view, only does it for the popovers it creates.
 */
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

const openPopovers: WeakSet<Gtk.Popover> = new WeakSet();
const waitingPopovers: WeakSet<Gtk.Popover> = new WeakSet();
const mountedPopovers: WeakSet<Gtk.Popover> = new WeakSet();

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

/**
 * GTK can only show a popover whose parent's window is on screen: a popover shown without a parent crashes, and one
 * shown before the compositor has shown its window blocks the application, waiting for a placement that never comes.
 * A popover also closes when its content outgrows the size it was placed at, so it opens after the commit has applied
 * its content. `defaultVisible` opens it the same way when it is created, and `visible={false}` closes it and cancels
 * an opening that is still waiting. While an `Activity` boundary hides the popover, opening and closing it only
 * update what the boundary reveals, and the reveal opens it the same way. Under `future.v3ControlledRestore`, removing
 * `visible` leaves the popover as it is.
 */
const popoverVisibility: ElementBehavior<Gtk.Popover> = {
    update: (popover, prev, next) => {
        const revealed = revealedVisibility(popover);

        if (revealed !== undefined) {
            if (revealed) {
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

type OverlayChildPositioner = (area: OverlaySize, natural: OverlaySize) => OverlayChildPosition;

const overlayChildPositioners: WeakMap<Gtk.Widget, OverlayChildPositioner | null> = new WeakMap();
const positioningOverlays: WeakSet<Gtk.Overlay> = new WeakSet();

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

/** Places the children of `overlay` that give their own position, after the `onGetChildPosition` handler it has. */
const placePositionedChildren = (overlay: Gtk.Overlay): void => {
    positioningOverlays.add(overlay);
    overlay.off("get-child-position", placeOverlayChild).on("get-child-position", placeOverlayChild);
};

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

/**
 * Places the marks of `scale` again when its range changes, or once the scale is back on screen.
 *
 * TODO: GTK 4.22 allocates only the trough of a scale whose range changes, so its marks stay where the former range put
 * them. Remove once a GTK release allocates the marks too and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2386
 */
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

const viewsRealizedUnwrapped: WeakSet<Gtk.TextView> = new WeakSet();

/**
 * Keeps `view` from wrapping its text while GTK realizes it, which happens between its parent's `realize` and `map`.
 *
 * TODO: GTK 4.22 lays out the paragraph of the cursor when it realizes a text view, which has no width then, so it wraps
 * the paragraph after every word, and a long one takes seconds. Remove once a GTK release waits for the width and GTKX
 * requires it.
 * https://github.com/gtkx-org/gtkx/issues/3186
 */
const realizeUnwrapped = (view: Gtk.TextView): void => {
    if (viewsRealizedUnwrapped.has(view)) {
        return;
    }

    viewsRealizedUnwrapped.add(view);
    let parent: Gtk.Widget | null = null;

    const setWrapMode = (wrapMode: Gtk.WrapMode): void => {
        applyWrite("wrapMode", () => {
            view.setWrapMode(wrapMode);
        });
    };

    const unwrapUntilMapped = (): void => {
        const wrapMode = view.getWrapMode();
        setWrapMode(Gtk.WrapMode.NONE);
        parent?.once("map", () => {
            setWrapMode(wrapMode);
        });
    };

    view.on("notify::parent", () => {
        parent?.off("realize", unwrapUntilMapped);
        parent = view.getParent();
        parent?.on("realize", unwrapUntilMapped);
    });
};

/**
 * Formats the value of a realized spin button again with the new `onOutput` handler a render gives it, as GTK does when
 * the value changes, unless the user is editing its text.
 */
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

const actionGroupPrefix = (props: Props): string => (props[ACTION_GROUP_PREFIX_PROP] as string | null) ?? "";

const actionGroupsFor = (widget: Gtk.Widget): Map<Gio.ActionGroup, string> =>
    heldActionGroups.getOrInsertComputed(widget, () => new Map());

/** Gives `prefix` of `widget` the last action group the widget holds under it, or none when no group has it. */
const insertHeldActionGroup = (widget: Gtk.Widget, prefix: string): void => {
    const holding = [...actionGroupsFor(widget)].findLast(([, held]) => held === prefix);
    widget.insertActionGroup(prefix, holding?.[0] ?? null);
};

/** Moves an action group that a widget holds from its previous prefix to its new one. */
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

const findPosition = (model: Gio.ListModel, item: GObject.Object): number =>
    itemRange(0, model.getNItems()).findIndex((position) => model.getItem(position) === item);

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
            methodSlot<Gtk.Widget, Gtk.EventController>(
                "controllers",
                Gtk.EventController,
                "addController",
                "removeController",
            ),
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
        behaviors: [rowSlot<Gtk.FlowBox, Gtk.FlowBoxChild>(Gtk.FlowBoxChild, keepingSelectedChild)],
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
        behaviors: [
            methodSlot<Gtk.ShortcutController, Gtk.Shortcut>(
                "shortcuts",
                Gtk.Shortcut,
                "addShortcut",
                "removeShortcut",
            ),
        ],
    },
    GtkCallbackAction: {
        behaviors: [
            {
                create: (props) => Gtk.CallbackAction.new(props.callback as Gtk.ShortcutFunc),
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
            },
        ],
    },
    GtkShortcutTrigger: {
        behaviors: [
            {
                create: (props) => {
                    const trigger = Gtk.ShortcutTrigger.parseString(props.accelerator as string);

                    if (trigger === null) {
                        throw new Error("Invalid shortcut accelerator");
                    }

                    return trigger;
                },
            },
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
    GtkTextView: {
        behaviors: [
            textViewBufferChild,
            textViewOverlay,
            textViewAnchorChildren,
            {
                update: (view) => {
                    realizeUnwrapped(view);

                    return undefined;
                },
            },
        ],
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
                reorder: (view, _column, info) => {
                    orderColumns(view, info.children);
                },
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
            unorderedSlot<Gtk.ConstraintLayout, Gtk.Constraint>(
                "constraints",
                Gtk.Constraint,
                "addConstraint",
                "removeConstraint",
            ),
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
                reorder: (notebook, child, info) => {
                    notebook.reorderChild(child, info.index);
                },
                detach: (notebook, child, info) => {
                    // TODO: GTK 4.22 reports a removed page at the wrong position, which crashes a list view that
                    // shows the notebook's pages. Remove this check once a GTK release reports the position the page
                    // had and GTKX requires it. https://github.com/gtkx-org/gtkx/issues/2615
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
                (page, pinned) => tabViewParent(page.getChild())?.setPagePinned(page, pinned),
                false,
            ),
            value<Adw.TabPage, boolean>("selected", (page, selected) => {
                if (selected) {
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
                remove: (bar, offset) => {
                    bar.removeOffsetValue(offset.name);
                },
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
    GListStore: {
        behaviors: [
            slot<Gio.ListStore, GObject.Object>("children", GObject.Object, {
                attach: (store, item, info) => {
                    store.insert(info.index, item);
                },
                reorder: (store, item, info) => {
                    store.remove(store.find(item)[1]);
                    store.insert(info.index, item);
                },
                detach: (store, item) => {
                    store.remove(store.find(item)[1]);
                },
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
        behaviors: [sidebarSections],
    },
    AdwSidebarSection: {
        behaviors: [sidebarItems],
    },
    AdwMultiLayoutView: {
        behaviors: [multiLayoutLayouts, multiLayoutSlots],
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
        ],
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
    AdwPreferencesDialog: {
        behaviors: [preferencesPages, subpages],
    },
    AdwPreferencesWindow: {
        behaviors: [preferencesPages, subpages],
    },
    AdwPreferencesGroup: {
        behaviors: [methodSlot<Adw.PreferencesGroup, Gtk.Widget>("children", Gtk.Widget, "add", "remove")],
    },
    AdwTabView: {
        behaviors: [
            slot<Adw.TabView, Gtk.Widget>("children", Gtk.Widget, {
                attach: attachTabPage,
                reorder: (view, _child, info) => {
                    reorderTabPages(view, info.children);

                    return info.adopted;
                },
                detach: (_view, child, info) => {
                    const owner = tabViewParent(child);

                    if (info.adopted instanceof Adw.TabPage && owner !== null) {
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
        behaviors: [switcherTabs],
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
    const rendered: WeakMap<P, Props> = new WeakMap();
    const check = (object: P): string | null =>
        rendered.get(object)?.[prop] === true && !isOpen(object) && object.getParent() !== null
            ? `${describeElement(object, {})} was dismissed by the user while the app still passes ${prop}={true}. ${advice}`
            : null;

    return {
        update: (object, _prev, next) => {
            if (!rendered.has(object)) {
                watchDismissal(object, signal, `${getTypeName(object)}:${prop}`, () => check(object));
            }

            rendered.set(object, next);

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
