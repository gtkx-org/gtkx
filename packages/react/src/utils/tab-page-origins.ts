import type * as Adw from "@gtkx/gi/adw";

/** The view a dragged `<AdwTabPage>` came from, and its position there. */
type TabPageOrigin = { view: Adw.TabView; position: number };

const origins: WeakMap<Adw.TabPage, TabPageOrigin> = new WeakMap();

/** Records where the pages for which `isRendered` returns `true` are dragged from as they leave `view`. */
const watchTabPageOrigins = (view: Adw.TabView, isRendered: (page: Adw.TabPage) => boolean): void => {
    view.connect("page-attached", (page) => {
        origins.delete(page);
    });
    view.connect("page-detached", (page, position) => {
        if (isRendered(page)) {
            origins.set(page, { view, position });
        }
    });
};

/** Returns where an `<AdwTabPage>` in a view that does not render it was dragged from, once for each drag. */
const takeTabPageOrigin = (page: Adw.TabPage): TabPageOrigin | undefined => {
    const origin = origins.get(page);
    origins.delete(page);

    return origin;
};

export { takeTabPageOrigin, type TabPageOrigin, watchTabPageOrigins };
