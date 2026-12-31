import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import { onceSignal } from "@gtkx/runtime";
import { drain } from "@gtkx/utils";
import { closeWidget, finishClosing, isClosing } from "./closing-dialogs.js";
import { releaseFocus } from "./focus.js";
import { DEFAULT_SLOT, elementNodes } from "./node.js";
import { applyMutation } from "./signals.js";

const removedPages: WeakSet<Adw.NavigationPage> = new WeakSet();
const dismissedPages: Set<Adw.NavigationPage> = new Set();
const changedViews: Set<Adw.NavigationView> = new Set();

const addNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    view.add(page);
    removedPages.delete(page);
};

const getPageStack = (view: Adw.NavigationView): Adw.NavigationPage[] =>
    [...view.getNavigationStack()] as Adw.NavigationPage[];

const removeOnceHidden = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    onceSignal(page, "hidden", () => {
        if (removedPages.has(page) && page.getParent() === view) {
            view.remove(page);
        }
    });
};

const removeNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    removedPages.add(page);
    changedViews.add(view);

    if (isClosing(page) && !getPageStack(view).includes(page)) {
        removeOnceHidden(view, page);
    } else {
        view.remove(page);
    }
};

const replaceRemovedPage = (page: Adw.NavigationPage, tag: string): void => {
    const view = page.getParent();
    const removed = view instanceof Adw.NavigationView ? view.findPage(tag) : null;

    if (!(view instanceof Adw.NavigationView) || removed === null || !removedPages.has(removed)) {
        return;
    }

    const stack = getPageStack(view);

    if (stack.includes(removed)) {
        view.replace(stack.map((shown) => (shown === removed ? page : shown)));
    } else {
        view.remove(removed);
    }
};

const getRenderedPages = (view: Adw.NavigationView): Adw.NavigationPage[] =>
    (elementNodes.get(view)?.placements.get(DEFAULT_SLOT) ?? [])
        .map(({ object }) => object)
        .filter((object) => object instanceof Adw.NavigationPage);

const releasePageFocus = (page: Adw.NavigationPage): void => {
    const node = elementNodes.get(page);

    if (node !== undefined) {
        releaseFocus(node);
    }
};

const leaveRemovedPages = (view: Adw.NavigationView): void => {
    const stack = getPageStack(view);
    const visible = stack.at(-1);
    const kept = stack.filter((page) => page === visible || !removedPages.has(page));

    if (kept.length < stack.length) {
        view.replace(kept);
    }

    if (visible !== undefined && removedPages.has(visible) && !view.pop()) {
        releasePageFocus(visible);
        view.replace(getRenderedPages(view).slice(0, 1));
    }
};

const flushRemovedPages = (): void => {
    drain(changedViews, (view) => {
        applyMutation(() => {
            leaveRemovedPages(view);
        });
    });

    drain(dismissedPages, (page) => {
        if (!removedPages.has(page)) {
            finishClosing(page);
        }
    });
};

const dismissPage = (page: Adw.NavigationPage): void => {
    const view = page.getParent();

    if (view instanceof Adw.NavigationView && getRenderedPages(view).includes(page)) {
        dismissedPages.add(page);
        closeWidget(page, () => undefined);
    }
};

const isDismissedPage = (page: GObject.Object): boolean =>
    page instanceof Adw.NavigationPage && dismissedPages.has(page);

export {
    addNavigationPage,
    dismissPage,
    flushRemovedPages,
    getPageStack,
    isDismissedPage,
    removeNavigationPage,
    replaceRemovedPage,
};
