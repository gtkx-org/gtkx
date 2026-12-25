import * as Adw from "@gtkx/gi/adw";

const removedPages: WeakSet<Adw.NavigationPage> = new WeakSet();

/** Adds `page` to `view`, which keeps it if React removed it and is putting it in another place. */
const addNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    view.add(page);
    removedPages.delete(page);
};

/** Removes `page` from `view`, which keeps a page in its navigation stack, with its tag, until that page is popped. */
const removeNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    view.remove(page);
    removedPages.add(page);
};

/** The pages in the navigation stack of `view`, the visible one last. */
const getPageStack = (view: Adw.NavigationView): Adw.NavigationPage[] =>
    [...view.getNavigationStack()] as Adw.NavigationPage[];

/** Puts `page` in place of the page of its view that has `tag`, if React removed that one and the view still has it. */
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

export { addNavigationPage, getPageStack, removeNavigationPage, replaceRemovedPage };
