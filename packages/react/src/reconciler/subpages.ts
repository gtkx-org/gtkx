import * as Adw from "@gtkx/gi/adw";
import { closeWidget, finishClosing, isClosing } from "./closing-dialogs.js";
import { keepingFocus } from "./focus.js";
import { dismissPage, getPageStack } from "./removed-pages.js";

type PreferencesHost = Adw.PreferencesDialog | Adw.PreferencesWindow;

const subpageHosts: WeakMap<Adw.NavigationPage, PreferencesHost> = new WeakMap();
const renderedSubpages: WeakMap<PreferencesHost, readonly Adw.NavigationPage[]> = new WeakMap();

const findOpenView = (page: Adw.NavigationPage): Adw.NavigationView | null => {
    const view = page.getParent();

    return view instanceof Adw.NavigationView && getPageStack(view).includes(page) ? view : null;
};

const recordSubpages = (host: PreferencesHost, pages: readonly Adw.NavigationPage[]): void => {
    renderedSubpages.set(host, pages);

    for (const page of pages) {
        subpageHosts.set(page, host);
    }
};

const isOpen = (page: Adw.NavigationPage): boolean => findOpenView(page) !== null;

const reorderSubpages = (host: PreferencesHost, pages: readonly Adw.NavigationPage[]): void => {
    recordSubpages(host, pages);
    const open = pages.filter(isOpen);
    const view = open.map(findOpenView).find((shown) => shown !== null);

    if (view === undefined) {
        return;
    }

    const isAnimated = view.getAnimateTransitions();
    view.setAnimateTransitions(false);

    keepingFocus(open, () => {
        view.replace(getPageStack(view).filter((page) => !open.includes(page)));

        for (const page of open) {
            view.push(page);
        }
    });

    view.setAnimateTransitions(isAnimated);
};

const isClosedSubpage = (page: Adw.NavigationPage): boolean => subpageHosts.has(page) && !isOpen(page);

const openSubpage = (page: Adw.NavigationPage): void => {
    const host = subpageHosts.get(page);

    if (host === undefined || isOpen(page)) {
        return;
    }

    finishClosing(page);
    const pages = renderedSubpages.get(host) ?? [];

    for (const other of pages) {
        if (other !== page && other.getTag() === page.getTag() && isClosedSubpage(other)) {
            other.setTag(null);
        }
    }

    const above = pages.slice(pages.indexOf(page)).find(isOpen);
    const view = above === undefined ? null : findOpenView(above);

    if (above === undefined || view === null) {
        host.pushSubpage(page);
    } else {
        view.replace(getPageStack(view).flatMap((other) => (other === above ? [page, above] : [other])));
    }
};

const closePage = (page: Adw.NavigationPage): void => {
    const host = subpageHosts.get(page);

    if (host === undefined) {
        dismissPage(page);

        return;
    }

    if (isClosing(host)) {
        return;
    }

    closeWidget(page, () => {
        const view = findOpenView(page);

        if (view?.getVisiblePage() === page) {
            view.pop();
        } else {
            view?.replace(getPageStack(view).filter((other) => other !== page));
        }
    });
};

export { closePage, isClosedSubpage, openSubpage, type PreferencesHost, recordSubpages, reorderSubpages };
