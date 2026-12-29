import * as Adw from "@gtkx/gi/adw";

const removedPages: WeakSet<Adw.NavigationPage> = new WeakSet();

const addNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    view.add(page);
    removedPages.delete(page);
};

const removeNavigationPage = (view: Adw.NavigationView, page: Adw.NavigationPage): void => {
    view.remove(page);
    removedPages.add(page);
};

const getPageStack = (view: Adw.NavigationView): Adw.NavigationPage[] =>
    [...view.getNavigationStack()] as Adw.NavigationPage[];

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
