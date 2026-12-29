import type { ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwHeaderBar,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { GtkBox, GtkScrolledWindow, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { rootElement } from "@gtkx/react";
import { StoryCatalog, Storybook } from "@gtkx/storybook/explorer";
import { act, configure, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { NoteButton } from "./guide/actions-context-menu.js";
import { MainMenu } from "./guide/actions-main-menu.js";
import { Shortcuts } from "./guide/actions-shortcuts.js";
import { Toolbar } from "./guide/actions-toolbar.js";
import { Circle } from "./guide/cairo-circle.js";
import { EmployeeTable } from "./guide/components-column-view.js";
import { SourceTypePicker } from "./guide/components-drop-down.js";
import { Tasks as EmptyTasks } from "./guide/components-empty-list.js";
import { NameGrid } from "./guide/components-grid.js";
import { ReadingList } from "./guide/components-large-list.js";
import { Sidebar } from "./guide/components-list-box.js";
import { Playlist } from "./guide/components-list-hooks.js";
import { TaskList } from "./guide/components-list-view.js";
import { AppMenu } from "./guide/components-menu-widget.js";
import { FolderList } from "./guide/components-native-items.js";
import { DocumentList } from "./guide/components-row-menu-button.js";
import { CityTable } from "./guide/components-sort-model.js";
import { Editor } from "./guide/components-stack.js";
import { Documents as TabDocuments } from "./guide/components-tabs.js";
import { Notifications } from "./guide/components-toasts.js";
import { AccentOverride } from "./guide/css-accent.js";
import { DueLabel } from "./guide/css-overdue.js";
import { VolumeSlider } from "./guide/css-slider.js";
import { PreferencesForm } from "./guide/forms-preferences.js";
import { App as StarterApp } from "./guide/getting-started-app.js";
import { Greeting } from "./guide/internationalization-greeting.js";
import { InvitePanel } from "./guide/jsx-elements-layout.js";
import { ShoppingList } from "./guide/jsx-elements-text-tags.js";
import { RenameDialog } from "./guide/modals-rename-dialog.js";
import { MemberAvatar } from "./guide/modals-tooltip.js";
import { EditorWindow } from "./guide/modals-unsaved-changes.js";
import { MainWindow } from "./guide/native-state-breakpoint.js";
import { SystemAppearance } from "./guide/native-state-system-appearance.js";
import { App as DrawerApp } from "./guide/navigation-drawer.js";
import { Cards } from "./guide/navigation-modal.js";
import { Mail as SplitMail } from "./guide/navigation-split-view.js";
import { Notes } from "./guide/navigation-stack.js";
import { Documents as TabViewDocuments } from "./guide/navigation-tab-view.js";
import { Mail as TabMail } from "./guide/navigation-tabs.js";
import { ColorArea } from "./guide/opengl-color-area.js";
import * as buttonStories from "./guide/storybook/button.stories.js";
import { App as ActionsMenusShortcuts } from "./tutorial/actions-menus-shortcuts/src/app.js";
import { App as AdaptiveLayout } from "./tutorial/an-adaptive-layout/src/app.js";
import { App as Internationalization } from "./tutorial/internationalization/src/app.js";
import { restoreMessages, translateMessages } from "./tutorial/locale.js";
import { App as NoteLinks } from "./tutorial/note-links/src/app.js";
import { seedNotes, taggedNotes } from "./tutorial/notes.js";
import { App as Packaging } from "./tutorial/packaging/src/app.js";
import { App as PreferencesAndTheming } from "./tutorial/preferences-and-theming/src/app.js";
import { App as SavingAndWatching } from "./tutorial/saving-and-watching/src/app.js";
import { App as SearchInAWorker } from "./tutorial/search-in-a-worker/src/app.js";
import * as previewStories from "./tutorial/storybook/src/preview/markdown-preview.stories.js";
import { App as TagsAndFrontMatter } from "./tutorial/tags-and-front-matter/src/app.js";
import { App as MarkdownPreview } from "./tutorial/the-markdown-preview/src/app.js";
import { App as NoteEditor } from "./tutorial/the-note-editor/src/app.js";
import { App as NotesFolder } from "./tutorial/the-notes-folder/src/app.js";
import { defaultFolder } from "./tutorial/the-notes-folder/src/notes/files.js";
import { App as TrashAndToasts } from "./tutorial/trash-and-toasts/src/app.js";
import { App as FirstWindow } from "./tutorial/your-first-window/src/app.js";

type Box = { x: number; y: number; width: number; height: number };
type Regions = Record<string, Box>;
type Measurement = { width: number; height: number; regions: Regions };

type FigureOptions = {
    before?: () => void | Promise<void>;
    prepare?: () => Promise<void>;
    regions?: () => Regions;
    after?: () => void;
};

const storyCatalog = new StoryCatalog();
const guideStoryCatalog = new StoryCatalog();
const outputDir = fileURLToPath(new URL("../public/figures/", import.meta.url));
const regionsFile = fileURLToPath(new URL("../.vitepress/theme/landing/hero-regions.json", import.meta.url));

const schemes = [
    ["light", Adw.ColorScheme.FORCE_LIGHT],
    ["dark", Adw.ColorScheme.FORCE_DARK],
] as const;

const WAIT_TIMEOUT_MS = 10_000;
const LINE_PADDING = 6;
const measurements = new Map<string, Measurement>();

function SampleWindow({
    title,
    width = 360,
    height = 260,
    actions,
    children,
}: {
    title: string;
    width?: number;
    height?: number;
    actions?: ReactNode;
    children: ReactNode;
}) {
    return (
        <AdwApplication>
            <AdwApplicationWindow title={title} defaultWidth={width} defaultHeight={height} actions={actions}>
                <AdwToolbarView top={<AdwHeaderBar />}>
                    <GtkScrolledWindow>{children}</GtkScrolledWindow>
                </AdwToolbarView>
            </AdwApplicationWindow>
        </AdwApplication>
    );
}

function NavigationWindow({
    title,
    width,
    height,
    children,
}: {
    title: string;
    width: number;
    height: number;
    children: ReactNode;
}) {
    return (
        <AdwApplication>
            <AdwApplicationWindow title={title} defaultWidth={width} defaultHeight={height}>
                <NavigationContainer>{children}</NavigationContainer>
            </AdwApplicationWindow>
        </AdwApplication>
    );
}

function ActionsWindow({
    width,
    height,
    start,
    menu = <MainMenu />,
    hasSidebar = false,
    children,
}: {
    width: number;
    height: number;
    start?: ReactElement;
    menu?: ReactElement;
    hasSidebar?: boolean;
    children?: ReactNode;
}) {
    return (
        <AdwApplication
            actionAccels={[
                { detailedActionName: "win.new", accels: ["<Control>n"] },
                { detailedActionName: "win.shortcuts", accels: ["<Control>question"] },
                { detailedActionName: "app.quit", accels: ["<Control>q"] },
            ]}
            actions={<GSimpleAction name="quit" />}
        >
            <AdwApplicationWindow
                title="Notes"
                defaultWidth={width}
                defaultHeight={height}
                actions={
                    <>
                        <GSimpleAction name="new" />
                        <GSimpleAction name="open" parameterType={GLib.VariantType.new("s")} />
                        <GSimpleAction name="preview" state={GLib.Variant.newBoolean(true)} />
                        <GSimpleAction name="preferences" />
                        <GSimpleAction name="shortcuts" />
                        <GSimpleAction name="about" />
                    </>
                }
            >
                {hasSidebar ? (
                    <AdwNavigationSplitView
                        minSidebarWidth={240}
                        sidebar={
                            <AdwNavigationPage title="Notes">
                                <AdwToolbarView top={<AdwHeaderBar end={menu} />} />
                            </AdwNavigationPage>
                        }
                    >
                        <AdwNavigationPage title="Welcome">
                            <AdwToolbarView top={<AdwHeaderBar />} />
                        </AdwNavigationPage>
                    </AdwNavigationSplitView>
                ) : (
                    <AdwToolbarView top={<AdwHeaderBar start={start} end={menu} />}>{children}</AdwToolbarView>
                )}
            </AdwApplicationWindow>
        </AdwApplication>
    );
}

const appWindow = (): Adw.ApplicationWindow => {
    const window = Gtk.Window.listToplevels().find((widget) => widget instanceof Adw.ApplicationWindow);

    if (window === undefined) {
        throw new TypeError("No application window is open");
    }

    return window;
};

const settled = (widget: Gtk.Widget, isReady: () => boolean): Promise<void> =>
    new Promise((resolve, reject) => {
        let readyFrames = 0;
        let tickId = 0;

        const timeout = setTimeout(() => {
            widget.removeTickCallback(tickId);
            reject(new Error(`The window did not settle within ${String(WAIT_TIMEOUT_MS)} ms`));
        }, WAIT_TIMEOUT_MS);

        tickId = widget.addTickCallback(() => {
            readyFrames = isReady() ? readyFrames + 1 : 0;

            if (readyFrames < 2) {
                return GLib.SOURCE_CONTINUE;
            }

            clearTimeout(timeout);
            resolve();

            return GLib.SOURCE_REMOVE;
        });
    });

const resizeAppWindow = (width: number, height: number): Promise<void> => {
    const window = appWindow();
    window.setDefaultSize(width, height);

    return settled(window, () => window.getWidth() === width && window.getHeight() === height);
};

const settledScreen = async (): Promise<void> => {
    const windows = Gtk.Window.listToplevels()
        .filter((widget) => widget instanceof Gtk.Window)
        .filter((window) => window.getMapped());

    const isActive = (): boolean => windows.some((window) => window.isActive());
    await Promise.all(windows.map((window) => settled(window, isActive)));
};

const round = (value: number): number => Math.round(value * 2) / 2;

const getBounds = (widget: Gtk.Widget): Box => {
    const [isComputed, bounds] = widget.computeBounds(appWindow());

    if (!isComputed) {
        throw new TypeError("The widget is not inside the application window");
    }

    return {
        x: round(bounds.getX()),
        y: round(bounds.getY()),
        width: round(bounds.getWidth()),
        height: round(bounds.getHeight()),
    };
};

const union = (boxes: Box[]): Box => {
    const x = Math.min(...boxes.map((box) => box.x));
    const y = Math.min(...boxes.map((box) => box.y));

    return {
        x,
        y,
        width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
        height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
    };
};

const closest = <T extends Gtk.Widget>(widget: Gtk.Widget, type: abstract new (...args: never[]) => T): T => {
    for (let current: Gtk.Widget | null = widget; current !== null; current = current.getParent()) {
        if (current instanceof type) {
            return current;
        }
    }

    throw new TypeError(`The widget has no ${type.name} ancestor`);
};

const linesBox = (view: Gtk.TextView, lineCount: number): Box => {
    const buffer = view.getBuffer();
    const origin = getBounds(view);
    const edges = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

    for (let line = 0; line < lineCount; line++) {
        const [, start] = buffer.getIterAtLine(line);
        const end = start.copy();
        end.forwardToLineEnd();
        const first = view.getIterLocation(start);
        const last = view.getIterLocation(end);
        edges.left = Math.min(edges.left, first.x);
        edges.top = Math.min(edges.top, first.y);
        edges.right = Math.max(edges.right, last.x + last.width);
        edges.bottom = Math.max(edges.bottom, first.y + first.height);
    }

    const [left, top] = view.bufferToWindowCoords(Gtk.TextWindowType.WIDGET, edges.left, edges.top);
    const [right, bottom] = view.bufferToWindowCoords(Gtk.TextWindowType.WIDGET, edges.right, edges.bottom);

    return {
        x: round(origin.x + left - LINE_PADDING),
        y: round(origin.y + top - LINE_PADDING),
        width: round(right - left + LINE_PADDING * 2),
        height: round(bottom - top + LINE_PADDING * 2),
    };
};

function seedProject() {
    mkdirSync(projectFolder, { recursive: true });

    for (const name of ["todo.md", "notes.md", "budget.ods", "photo.png"]) {
        writeFileSync(join(projectFolder, name), "");
    }
}

function seedNotesWithSettings() {
    seedNotes(defaultFolder(), taggedNotes);
    const settings = Gio.Settings.new("dev.gtkx.Notes");
    const isDark = Adw.StyleManager.getDefault().getColorScheme() === Adw.ColorScheme.FORCE_DARK;
    settings.setString("color-scheme", isDark ? "dark" : "light");
    settings.setInt("window-width", 720);
    settings.setInt("window-height", 480);
}

function preferSystemScheme() {
    const isDark = Adw.StyleManager.getDefault().getColorScheme() === Adw.ColorScheme.FORCE_DARK;
    Gio.Settings.new("org.gnome.desktop.interface").setEnum("color-scheme", isDark ? 1 : 0);
}

function resetSystemScheme() {
    Gio.Settings.new("org.gnome.desktop.interface").reset("color-scheme");
}

const recordMeasurement = (name: string, regions: Regions): void => {
    const window = appWindow();
    const measured = { width: window.getWidth(), height: window.getHeight(), regions };
    const previous = measurements.get(name);

    if (previous !== undefined && JSON.stringify(previous) !== JSON.stringify(measured)) {
        throw new Error(`${name} measures differently in the light and dark styles`);
    }

    measurements.set(name, measured);
};

const storedMeasurements = (): object => {
    if (!existsSync(regionsFile)) {
        return {};
    }

    const stored: unknown = JSON.parse(readFileSync(regionsFile, "utf8"));

    return typeof stored === "object" && stored !== null ? stored : {};
};

configure({ asyncUtilTimeout: WAIT_TIMEOUT_MS });

const projectFolder = join(homedir(), "Project");

const figures: [name: string, element: ReactNode, options?: FigureOptions][] = [
    ["tutorial-your-first-window", <FirstWindow />],
    [
        "tutorial-the-notes-folder",
        <NotesFolder />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
            },
        },
    ],
    [
        "tutorial-the-note-editor",
        <NoteEditor />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text" });
            },
        },
    ],
    [
        "tutorial-saving-and-watching",
        <SavingAndWatching />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text" });
                writeFileSync(join(defaultFolder(), "Groceries.md"), "# Groceries\n\nOat milk, lemons, basil.\n");
                await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Groceries" });
            },
        },
    ],
    [
        "tutorial-the-markdown-preview",
        <MarkdownPreview />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Preview" }));
                const preview = within(await screen.findByRole(Gtk.AccessibleRole.DOCUMENT, { name: "Preview" }));
                await preview.findByRole(Gtk.AccessibleRole.HEADING, { name: "Milestones" });
            },
        },
    ],
    [
        "tutorial-an-adaptive-layout",
        <AdaptiveLayout />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await resizeAppWindow(360, 480);

                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" });
                await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text" });
            },
        },
    ],
    [
        "tutorial-actions-menus-shortcuts",
        <ActionsMenusShortcuts />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                const recipes = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Recipes" });
                await userEvent.keyboard(recipes, "{Control>}n{/Control}");
                await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Untitled" });
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Keyboard Shortcuts" });
            },
        },
    ],
    [
        "tutorial-search-in-a-worker",
        <SearchInAWorker />,
        {
            before: () => seedNotes(defaultFolder()),
            prepare: async () => {
                await userEvent.type(
                    await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX, { name: "Search Notes" }),
                    "kickoff",
                );

                await waitFor(() => {
                    expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Recipes" })).toBeNull();
                });

                expect(screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM)).toHaveLength(2);
            },
        },
    ],
    [
        "tutorial-tags-and-front-matter",
        <TagsAndFrontMatter />,
        {
            before: () => seedNotes(defaultFolder(), taggedNotes),
            prepare: async () => {
                await userEvent.selectOptions(
                    await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "All Notes" }),
                    1,
                );

                await waitFor(() => {
                    expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Trip to Lisbon" })).toBeNull();
                });

                expect(screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM)).toHaveLength(2);
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Book club" }));

                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Preview (Ctrl+Shift+P)" }),
                );

                const preview = within(await screen.findByRole(Gtk.AccessibleRole.DOCUMENT, { name: "Preview" }));
                await preview.findByText("#reading");
            },
        },
    ],
    [
        "tutorial-trash-and-toasts",
        <TrashAndToasts />,
        {
            before: () => seedNotes(defaultFolder(), taggedNotes),
            prepare: async () => {
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Recipes" }));
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Note Menu" }));
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Move to Trash" }));
                await screen.findByText("“Recipes” moved to Trash");

                await waitFor(() => {
                    expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Recipes" })).toBeNull();
                });
            },
        },
    ],
    [
        "tutorial-preferences-and-theming",
        <PreferencesAndTheming />,
        {
            before: seedNotesWithSettings,
            prepare: async () => {
                await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Preferences" }));
                await screen.findByText("Notes Folder");
            },
            regions: () => {
                const folder = closest(screen.getByText("Notes Folder"), Adw.ActionRow);
                const sheet = closest(folder, Adw.Dialog).getChild();

                if (sheet === null) {
                    throw new TypeError("The preferences dialog has no content");
                }

                return {
                    dialog: getBounds(sheet),
                    storage: getBounds(closest(folder, Adw.PreferencesGroup)),
                    combo: getBounds(closest(screen.getByText("Style"), Adw.ComboRow)),
                    folder: getBounds(folder),
                };
            },
        },
    ],
    [
        "tutorial-note-links",
        <NoteLinks />,
        {
            before: seedNotesWithSettings,
            prepare: async () => {
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Book club" }));
                const editor = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text" });
                await userEvent.type(editor, "[[");
                await within(editor).findByText("Trip to Lisbon");

                await waitFor(() => {
                    expect(readFileSync(join(defaultFolder(), "Book club.md"), "utf8")).toContain("[[");
                });
            },
        },
    ],
    [
        "tutorial-storybook",
        <Storybook
            catalog={storyCatalog}
            applicationId="dev.gtkx.Notes.Storybook"
            initialStoryId="preview-markdown--formatting"
        />,
        {
            before: () => storyCatalog.load([]),
            prepare: async () => {
                await act(() =>
                    storyCatalog.load([
                        {
                            id: "src/preview/markdown-preview.stories.tsx",
                            title: "src/preview/markdown-preview",
                            load: () => Promise.resolve(previewStories),
                        },
                    ]),
                );

                await resizeAppWindow(880, 540);
                await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Formatting" });
            },
        },
    ],
    [
        "tutorial-internationalization",
        <Internationalization />,
        {
            before: () => {
                translateMessages(
                    fileURLToPath(new URL("tutorial/internationalization/po/fr.po", import.meta.url)),
                    "fr",
                    "fr_FR.UTF-8",
                );

                seedNotesWithSettings();
            },
            prepare: async () => {
                await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu principal" }));
                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Préférences" });
            },
            after: restoreMessages,
        },
    ],
    [
        "tutorial-packaging",
        <Packaging />,
        {
            before: seedNotesWithSettings,
            prepare: async () => {
                await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "About Notes" }));
                await screen.findByText("1.0.0");
            },
        },
    ],
    [
        "landing-notes-preview",
        <Packaging />,
        {
            before: () => {
                seedNotesWithSettings();
                Gio.Settings.new("dev.gtkx.Notes").setBoolean("preview", true);
            },
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                const preview = within(await screen.findByRole(Gtk.AccessibleRole.DOCUMENT, { name: "Preview" }));
                await preview.findByRole(Gtk.AccessibleRole.HEADING, { name: "Milestones" });
            },
            regions: () => {
                const row = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" });

                return {
                    list: union(screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM).map(getBounds)),
                    search: getBounds(screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX, { name: "Search Notes" })),
                    filter: getBounds(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "All Notes" })),
                    row: getBounds(row),
                };
            },
            after: () => {
                Gio.Settings.new("dev.gtkx.Notes").reset("preview");
            },
        },
    ],
    [
        "landing-notes-editor",
        <Packaging />,
        {
            before: seedNotesWithSettings,
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Website relaunch" }),
                );

                await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text" });
            },
            regions: () => {
                const view = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Note text", as: Gtk.TextView });
                const [start, end] = view.getBuffer().getBounds();

                const heading = view
                    .getBuffer()
                    .getText(start, end, false)
                    .split("\n")
                    .findIndex((line) => line.startsWith("# "));

                return { view: getBounds(view), language: linesBox(view, heading + 1) };
            },
        },
    ],
    ["guide-getting-started-app", <StarterApp />],
    [
        "guide-opengl-color-area",
        <SampleWindow title="OpenGL">
            <ColorArea />
        </SampleWindow>,
    ],
    [
        "guide-forms-preferences",
        <SampleWindow title="Forms" width={420} height={300}>
            <PreferencesForm onSave={() => {}} />
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

                await waitFor(() => {
                    expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Display name" })).toBeInvalid();
                });
            },
        },
    ],
    [
        "guide-native-state-breakpoint",
        <AdwApplication>
            <MainWindow />
        </AdwApplication>,
        { prepare: () => resizeAppWindow(360, 294) },
    ],
    [
        "guide-native-state-system-appearance",
        <SampleWindow title="Appearance" width={420} height={260}>
            <AdwPreferencesPage>
                <AdwPreferencesGroup title="System">
                    <SystemAppearance />
                </AdwPreferencesGroup>
            </AdwPreferencesPage>
        </SampleWindow>,
        {
            before: preferSystemScheme,
            prepare: async () => {
                await screen.findByText("Monospace font");
            },
            after: resetSystemScheme,
        },
    ],
    [
        "guide-internationalization-greeting",
        <SampleWindow title="Greeting" height={200}>
            <Greeting name="Ada" />
        </SampleWindow>,
    ],
    [
        "guide-internationalization-greeting-fr",
        <SampleWindow title="Greeting" height={200}>
            <Greeting name="Ada" />
        </SampleWindow>,
        {
            before: () => {
                translateMessages(
                    fileURLToPath(new URL("guide/internationalization-fr.po", import.meta.url)),
                    "fr",
                    "fr_FR.UTF-8",
                );
            },
            prepare: async () => {
                await screen.findByText("Bonjour, Ada !");
            },
            after: restoreMessages,
        },
    ],
    [
        "guide-storybook-explorer",
        <Storybook
            catalog={guideStoryCatalog}
            applicationId="dev.gtkx.Figures.Storybook"
            initialStoryId="components-button--default"
        />,
        {
            before: () => guideStoryCatalog.load([]),
            prepare: async () => {
                await act(() =>
                    guideStoryCatalog.load([
                        {
                            id: "src/button.stories.tsx",
                            title: "src/button",
                            load: () => Promise.resolve(buttonStories),
                        },
                    ]),
                );

                await resizeAppWindow(880, 540);
                await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Disabled" });
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));
            },
        },
    ],
    [
        "guide-components-list-view",
        <SampleWindow title="ListView">
            <TaskList />
        </SampleWindow>,
    ],
    [
        "guide-components-empty-list",
        <SampleWindow title="Tasks" height={380}>
            <EmptyTasks tasks={[]} />
        </SampleWindow>,
    ],
    [
        "guide-components-column-view",
        <SampleWindow title="ColumnView">
            <EmployeeTable />
        </SampleWindow>,
    ],
    [
        "guide-components-list-hooks",
        <SampleWindow title="List hooks">
            <Playlist
                tracks={[
                    { id: "intro", title: "Intro" },
                    { id: "harbour", title: "Harbour Lights" },
                    { id: "night", title: "Night Train" },
                    { id: "outro", title: "Outro" },
                ]}
            />
        </SampleWindow>,
    ],
    [
        "guide-components-native-items",
        <SampleWindow title="Native models">
            <FolderList folder={Gio.File.newForPath(projectFolder)} />
        </SampleWindow>,
        {
            before: seedProject,
            prepare: async () => {
                await screen.findByText("notes.md");
            },
        },
    ],
    [
        "guide-components-sort-model",
        <SampleWindow title="Sorting" height={300}>
            <CityTable />
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.COLUMN_HEADER, { name: "City" }));
            },
        },
    ],
    [
        "guide-components-large-list",
        <SampleWindow title="Large lists" height={300}>
            <ReadingList />
        </SampleWindow>,
        {
            prepare: async () => {
                await screen.findByText("31.9 °C");
            },
        },
    ],
    [
        "guide-components-list-box",
        <SampleWindow title="GtkListBox">
            <Sidebar />
        </SampleWindow>,
    ],
    [
        "guide-components-tabs",
        <SampleWindow title="AdwTabView" width={400}>
            <TabDocuments />
        </SampleWindow>,
        {
            prepare: async () => {
                await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Ideas" });
            },
        },
    ],
    [
        "guide-components-stack",
        <SampleWindow title="GtkStack">
            <Editor />
        </SampleWindow>,
        {
            prepare: async () => {
                await screen.findByText("Preview");
            },
        },
    ],
    [
        "guide-components-row-menu-button",
        <SampleWindow
            title="Row menus"
            actions={
                <>
                    <GSimpleAction name="rename" parameterType={GLib.VariantType.new("s")} />
                    <GSimpleAction name="delete" parameterType={GLib.VariantType.new("s")} />
                </>
            }
        >
            <DocumentList />
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.click(
                    await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions for Itinerary" }),
                );

                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Delete" });
            },
        },
    ],
    [
        "guide-components-drop-down",
        <SampleWindow title="DropDown">
            <SourceTypePicker />
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
                await screen.findByText("Podcast");
            },
        },
    ],
    [
        "guide-components-menu-widget",
        <ActionsWindow width={600} height={300} hasSidebar menu={<AppMenu />} />,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Preferences" });
            },
        },
    ],
    [
        "guide-components-toasts",
        <SampleWindow title="Toasts">
            <Notifications />
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Show notification" }));
                await screen.findByText("Task saved");
            },
        },
    ],
    [
        "guide-components-grid",
        <SampleWindow title="GtkGrid">
            <NameGrid />
        </SampleWindow>,
    ],
    [
        "guide-jsx-elements-layout",
        <SampleWindow title="Team">
            <InvitePanel />
        </SampleWindow>,
    ],
    [
        "guide-jsx-elements-text-tags",
        <SampleWindow title="GtkTextView" height={200}>
            <ShoppingList />
        </SampleWindow>,
    ],
    [
        "guide-css-accent",
        <SampleWindow title="CSS">
            <AccentOverride />
        </SampleWindow>,
    ],
    [
        "guide-css-overdue",
        <SampleWindow title="CSS" height={200}>
            <DueLabel />
        </SampleWindow>,
    ],
    [
        "guide-css-slider",
        <SampleWindow title="CSS" height={200}>
            <VolumeSlider />
        </SampleWindow>,
        {
            prepare: async () => {
                const slider = await screen.findByRole(Gtk.AccessibleRole.SLIDER);
                slider.setStateFlags(Gtk.StateFlags.PRELIGHT, false);
            },
        },
    ],
    [
        "guide-cairo-circle",
        <SampleWindow title="Cairo">
            <Circle />
        </SampleWindow>,
    ],
    [
        "guide-modals-rename-dialog",
        <SampleWindow title="Lists" width={480} height={360}>
            <RenameDialog onRename={() => {}} onClose={() => {}} />
        </SampleWindow>,
    ],
    [
        "guide-modals-unsaved-changes",
        <AdwApplication>
            <EditorWindow isModified onSave={() => Promise.resolve(true)} onClose={() => {}}>
                <GtkTextView
                    leftMargin={12}
                    topMargin={12}
                    buffer={<GtkTextBuffer>Milk, bread and apples</GtkTextBuffer>}
                />
            </EditorWindow>
        </AdwApplication>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Close" }));
                await screen.findByText("Save Changes?");
            },
        },
    ],
    [
        "guide-modals-tooltip",
        <SampleWindow title="Team" width={360} height={200}>
            <GtkBox halign={Gtk.Align.CENTER} valign={Gtk.Align.START} marginTop={24}>
                <MemberAvatar name="Ada Lovelace" team="Analytical Engines" />
            </GtkBox>
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.hover(screen.getByRole(Gtk.AccessibleRole.IMG), { x: 24, y: 47 });
                await screen.findByText("Analytical Engines");
            },
        },
    ],
    [
        "guide-actions-main-menu",
        <ActionsWindow width={600} height={300} hasSidebar />,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "About Notes" });
            },
        },
    ],
    [
        "guide-actions-context-menu",
        <SampleWindow
            title="Notes"
            actions={
                <>
                    <GSimpleAction name="rename" />
                    <GSimpleAction name="delete" />
                </>
            }
        >
            <GtkBox halign={Gtk.Align.CENTER} valign={Gtk.Align.START} marginTop={24}>
                <NoteButton title="Shopping" onOpen={() => {}} />
            </GtkBox>
        </SampleWindow>,
        {
            prepare: async () => {
                await userEvent.pointer(
                    screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Shopping" }),
                    "[MouseRight]",
                );

                await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Delete" });
            },
        },
    ],
    ["guide-actions-toolbar", <ActionsWindow width={440} height={200} start={<Toolbar />} />],
    [
        "guide-actions-shortcuts",
        <ActionsWindow width={480} height={520}>
            <Shortcuts onClose={() => {}} />
        </ActionsWindow>,
        {
            prepare: async () => {
                await screen.findByText("Search notes");
            },
        },
    ],
    [
        "guide-navigation-stack",
        <NavigationWindow title="Notes" width={360} height={260}>
            <Notes />
        </NavigationWindow>,
    ],
    [
        "guide-navigation-stack-note",
        <NavigationWindow title="Notes" width={360} height={260}>
            <Notes />
        </NavigationWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open note 42" }));
                await screen.findByText("Showing note 42");
                await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" });
            },
        },
    ],
    [
        "guide-navigation-modal",
        <NavigationWindow title="Board" width={360} height={260}>
            <Cards />
        </NavigationWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open card 7" }));
                await screen.findByText("Editing card 7");
            },
        },
    ],
    [
        "guide-navigation-tab-view",
        <NavigationWindow title="Documents" width={440} height={280}>
            <TabViewDocuments />
        </NavigationWindow>,
        {
            prepare: async () => {
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open related" }));
                await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Related" });
            },
        },
    ],
    [
        "guide-navigation-tabs",
        <NavigationWindow title="Mail" width={360} height={440}>
            <TabMail unread={3} />
        </NavigationWindow>,
    ],
    [
        "guide-navigation-drawer",
        <NavigationWindow title="Mail" width={640} height={400}>
            <DrawerApp isNarrow={false} />
        </NavigationWindow>,
    ],
    [
        "guide-navigation-split-view",
        <NavigationWindow title="Mail" width={720} height={420}>
            <SplitMail />
        </NavigationWindow>,
    ],
];

const captures = figures.flatMap(([name, element, options]) =>
    schemes.map(([scheme, colorScheme]) => ({ name, file: `${name}-${scheme}.png`, element, options, colorScheme })),
);

describe("documentation figures", () => {
    afterAll(() => {
        if (measurements.size > 0) {
            const merged = { ...storedMeasurements(), ...Object.fromEntries(measurements) };
            writeFileSync(regionsFile, `${JSON.stringify(merged, null, 4)}\n`);
        }
    });

    it.each(captures)("captures $file", async ({ name, file, element, options, colorScheme }) => {
        Adw.StyleManager.getDefault().setColorScheme(colorScheme);

        try {
            await options?.before?.();
            await render(element, { container: rootElement });
            await options?.prepare?.();
            expect(Adw.StyleManager.getDefault().getDark()).toBe(colorScheme === Adw.ColorScheme.FORCE_DARK);

            if (options?.regions) {
                recordMeasurement(name, options.regions());
            }

            await settledScreen();
            await screen.screenshot({ scale: 2, path: `${outputDir}${file}` });
        } finally {
            options?.after?.();
        }
    });
});
