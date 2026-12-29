import type * as Adw from "@gtkx/gi/adw";

type TabPageOrigin = { view: Adw.TabView; position: number };

const origins: WeakMap<Adw.TabPage, TabPageOrigin> = new WeakMap();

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

const takeTabPageOrigin = (page: Adw.TabPage): TabPageOrigin | undefined => {
    const origin = origins.get(page);
    origins.delete(page);

    return origin;
};

export { takeTabPageOrigin, watchTabPageOrigins };
