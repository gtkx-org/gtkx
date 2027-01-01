import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";

type CreatedOwner = { owner: GObject.Object; model: Gio.ListModel; remove: () => void };
type CreateOwner = (box: Gtk.Box) => CreatedOwner;

const TITLES = ["First", "Second"];

const KEPT_OWNERS: Record<string, CreateOwner> = {
    AdwApplicationWindow: () => {
        const window = openDialogs(new Adw.ApplicationWindow());

        return present(window, window.getDialogs());
    },
    AdwLeaflet: (box) => {
        const leaflet = new Adw.Leaflet();

        for (const label of createLabels()) {
            leaflet.append(label);
        }

        return addTo(box, leaflet, leaflet.getPages());
    },
    AdwNavigationView: (box) => {
        const view = new Adw.NavigationView();

        for (const child of createLabels()) {
            view.push(new Adw.NavigationPage({ title: child.getLabel(), child }));
        }

        return addTo(box, view, view.getNavigationStack());
    },
    AdwSidebarSection: (box) => {
        const sidebar = new Adw.Sidebar();
        const section = new Adw.SidebarSection();

        for (const title of TITLES) {
            section.append(new Adw.SidebarItem({ title }));
        }

        sidebar.append(section);

        return { ...addTo(box, sidebar, section.getItems()), owner: section };
    },
    AdwSqueezer: (box) => {
        const squeezer = new Adw.Squeezer();

        for (const label of createLabels()) {
            squeezer.add(label);
        }

        return addTo(box, squeezer, squeezer.getPages());
    },
    AdwTabView: (box) => {
        const view = new Adw.TabView();

        for (const label of createLabels()) {
            view.append(label);
        }

        return addTo(box, view, view.getPages());
    },
    AdwToggleGroup: (box) => {
        const group = new Adw.ToggleGroup();

        for (const label of TITLES) {
            group.add(new Adw.Toggle({ label }));
        }

        return addTo(box, group, group.getToggles());
    },
    AdwViewStack: (box) => {
        const stack = createViewStack();

        return addTo(box, stack, stack.getPages());
    },
    "AdwViewStack whose pages are read as a property": (box) => {
        const stack = createViewStack();
        const { pages } = stack;

        if (pages === null) {
            throw new Error("The stack has no pages model");
        }

        return addTo(box, stack, pages);
    },
    AdwWindow: () => {
        const window = openDialogs(new Adw.Window());

        return present(window, window.getDialogs());
    },
    GtkAssistant: () => {
        const assistant = new Gtk.Assistant();

        for (const label of createLabels()) {
            assistant.appendPage(label);
        }

        return present(assistant, assistant.getPages());
    },
    GtkNotebook: (box) => {
        const notebook = new Gtk.Notebook();

        for (const label of createLabels()) {
            notebook.appendPage(label, null);
        }

        return addTo(box, notebook, notebook.getPages());
    },
};

const EMPTIED_OWNERS: Record<string, CreateOwner> = {
    AdwSidebar: (box) => createSidebar(box, Adw.SidebarMode.SIDEBAR),
    "AdwSidebar in page mode": (box) => createSidebar(box, Adw.SidebarMode.PAGE),
};

const CREATED_OWNERS: Record<string, CreateOwner> = { ...KEPT_OWNERS, ...EMPTIED_OWNERS };

const createSidebar = (box: Gtk.Box, mode: Adw.SidebarMode): CreatedOwner => {
    const sidebar = new Adw.Sidebar({ mode });

    for (const title of TITLES) {
        const section = new Adw.SidebarSection({ title });
        section.append(new Adw.SidebarItem({ title }));
        sidebar.append(section);
    }

    return addTo(box, sidebar, sidebar.getSections());
};

const createLabels = (): Gtk.Label[] => TITLES.map((label) => new Gtk.Label({ label }));

const addTo = <T extends Gtk.Widget>(box: Gtk.Box, owner: T, model: Gio.ListModel): CreatedOwner => {
    box.append(owner);

    return {
        owner,
        model,
        remove: () => {
            box.remove(owner);
        },
    };
};

const present = (window: Gtk.Window, model: Gio.ListModel): CreatedOwner => {
    window.present();

    return {
        owner: window,
        model,
        remove: () => {
            window.destroy();
        },
    };
};

const createViewStack = (): Adw.ViewStack => {
    const stack = new Adw.ViewStack();

    for (const label of createLabels()) {
        stack.add(label);
    }

    return stack;
};

const openDialogs = <T extends Adw.Window | Adw.ApplicationWindow>(window: T): T => {
    for (const child of createLabels()) {
        new Adw.Dialog({ child }).present(window);
    }

    return window;
};

export { CREATED_OWNERS, type CreateOwner, EMPTIED_OWNERS, KEPT_OWNERS };
