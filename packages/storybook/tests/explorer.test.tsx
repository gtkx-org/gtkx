/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwAlertDialog, AdwApplication, AdwApplicationWindow, AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { rootElement, useApplication, useParentWindow } from "@gtkx/react";
import { StoryCatalog, Storybook } from "@gtkx/storybook/explorer";
import { act, render, screen, userEvent, within } from "@gtkx/testing";
import { useState } from "react";
import { applicationId } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import * as counterStories from "./fixtures/counter.stories.js";

const loadCounter = async (): Promise<StoryCatalog> => {
    const catalog = new StoryCatalog();
    await catalog.load([{ id: "counter.stories.tsx", title: "Counter", load: () => Promise.resolve(counterStories) }]);

    return catalog;
};

const showExplorer = (catalog: StoryCatalog) => render(<Storybook catalog={catalog} />, { container: rootElement });

const Presentation = (): ReactNode => {
    const application = useApplication();
    const parent = useParentWindow();
    const [isOpen, setIsOpen] = useState(false);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel name="story-application">{application.getApplicationId() ?? "No application"}</GtkLabel>
            <GtkLabel name="story-parent">{parent?.getTitle() ?? "No parent"}</GtkLabel>
            <GtkButton
                label="Open dialog"
                onClicked={() => {
                    setIsOpen(true);
                }}
            />
            {isOpen && (
                <AdwAlertDialog
                    heading="Story dialog"
                    responses={[{ id: "close", label: "Close dialog" }]}
                    onResponse={() => {
                        setIsOpen(false);
                    }}
                />
            )}
        </GtkBox>
    );
};

describe("native story explorer", () => {
    it("selects, interacts with, resets, and switches native stories", async () => {
        const catalog = await loadCounter();
        await showExplorer(catalog);
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increment" }));
        expect(screen.getByName("count")).toHaveTextContent(/^3$/);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reset story" }));
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
        await userEvent.click(screen.getByName("storybook-story-components-counter--with-step"));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increment" }));
        expect(screen.getByName("count")).toHaveTextContent(/^5$/);
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
    });

    it("shows a story without playing it", async () => {
        const play = vi.fn();
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "played.stories.tsx",
                title: "Played",
                load: () =>
                    Promise.resolve({ default: { render: () => <GtkLabel>Ready</GtkLabel> }, Default: { play } }),
            },
        ]);

        await showExplorer(catalog);
        expect(await screen.findByText("Ready")).toBeVisible();
        expect(play).not.toHaveBeenCalled();
    });

    it("filters navigation without discarding the current preview state", async () => {
        const catalog = await loadCounter();
        await showExplorer(catalog);
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increment" }));
        const search = screen.getByName("storybook-search");
        await userEvent.type(search, "with step");
        expect(screen.queryByName("storybook-story-components-counter--default")).toBeNull();
        expect(screen.getByName("storybook-story-components-counter--with-step")).toBeVisible();
        expect(screen.getByName("count")).toHaveTextContent(/^3$/);
        await userEvent.clear(search);
        await userEvent.type(search, "no matching example");
        expect(screen.queryByName("storybook-story-components-counter--with-step")).toBeNull();
        expect(screen.getByName("count")).toHaveTextContent(/^3$/);
        await userEvent.clear(search);
        expect(screen.getByName("storybook-story-components-counter--default")).toBeVisible();
    });

    it("keeps story groups that share a title path together in first-occurrence order", async () => {
        const titles = [
            "Recipes/Card",
            "Pantry/Spices/Cumin",
            "Recipes/Grid",
            "Pantry/Tins/Olives",
            "Pantry/Spices/Pepper",
            "Recipes",
        ];

        const catalog = new StoryCatalog();

        await catalog.load(
            titles.map((title) => ({
                id: `${title}.stories.tsx`,
                title,
                load: () =>
                    Promise.resolve({
                        default: { ...counterStories.default, title },
                        Default: counterStories.Default,
                    }),
            })),
        );

        await showExplorer(catalog);
        const rows = screen.getAllByName(/^storybook-story-/).map((row) => row.getName());

        expect(rows).toEqual([
            "storybook-story-recipes--default",
            "storybook-story-recipes-card--default",
            "storybook-story-recipes-grid--default",
            "storybook-story-pantry-spices-cumin--default",
            "storybook-story-pantry-spices-pepper--default",
            "storybook-story-pantry-tins-olives--default",
        ]);
    });

    it("names the list of each component's stories after the component", async () => {
        const catalog = new StoryCatalog();

        await catalog.load(
            ["Forms/Entry", "Forms/Switch"].map((title) => ({
                id: `${title}.stories.tsx`,
                title,
                load: () =>
                    Promise.resolve({
                        default: { ...counterStories.default, title },
                        Default: counterStories.Default,
                    }),
            })),
        );

        await showExplorer(catalog);
        const stories = screen.getByRole(Gtk.AccessibleRole.LIST, { name: "Forms/Switch" });
        expect(within(stories).getByText("Default")).toBeVisible();
        expect(within(stories).getByName("storybook-story-forms-switch--default")).toBeVisible();
    });

    it("starts empty and updates after stories are loaded and removed", async () => {
        const catalog = new StoryCatalog();
        await showExplorer(catalog);
        expect(screen.queryByName("count")).toBeNull();
        expect(screen.getByText("0 stories")).toBeVisible();

        await act(() =>
            catalog.load([
                {
                    id: "counter.stories.tsx",
                    title: "Counter",
                    load: () => Promise.resolve({ default: counterStories.default, Default: counterStories.Default }),
                },
            ]),
        );

        expect(screen.getByText("1 story")).toBeVisible();
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
        await act(() => catalog.load([]));
        expect(screen.queryByName("count")).toBeNull();
        expect(screen.queryByName("storybook-story-components-counter--default")).toBeNull();
        expect(screen.getByText("0 stories")).toBeVisible();
    });

    it("opens a restarted explorer on its previous story and reports each selection", async () => {
        const catalog = new StoryCatalog();
        const selections: string[] = [];

        const Host = (): ReactNode => {
            const [, setHistory] = useState<string[]>([]);

            return (
                <Storybook
                    catalog={catalog}
                    initialStoryId="components-counter--with-step"
                    onStorySelected={(id) => {
                        selections.push(id);

                        if (selections.length < 5) {
                            setHistory((history) => [...history, id]);
                        }
                    }}
                />
            );
        };

        await render(<Host />, { container: rootElement });

        await act(() =>
            catalog.load([
                { id: "counter.stories.tsx", title: "Counter", load: () => Promise.resolve(counterStories) },
            ]),
        );

        expect(screen.getByName("story-context")).toHaveTextContent(/^components-counter--with-step\|/);
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        expect(screen.getByName("story-context")).toHaveTextContent(/^components-counter--default\|/);
        expect(selections).toEqual(["components-counter--with-step", "components-counter--default"]);
    });

    it("recomposes the selected story after metadata replacement", async () => {
        const catalog = await loadCounter();
        await showExplorer(catalog);
        await userEvent.click(screen.getByName("storybook-story-components-counter--default"));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increment" }));

        await act(() =>
            catalog.load([
                {
                    id: "counter.stories.tsx",
                    title: "Counter",
                    load: () =>
                        Promise.resolve({
                            ...counterStories,
                            default: {
                                ...counterStories.default,
                                args: { ...counterStories.default.args, initialCount: 40, label: "Updated increment" },
                            },
                        }),
                },
            ]),
        );

        expect(screen.getByName("count")).toHaveTextContent(/^40$/);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Updated increment" }));
        expect(screen.getByName("count")).toHaveTextContent(/^41$/);
    });

    it("retains initial selection when earlier stories appear and returns to it after removal", async () => {
        const catalog = await loadCounter();
        await showExplorer(catalog);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increment" }));

        const earlierModule = {
            default: { title: "Earlier", render: () => <GtkLabel name="earlier-story">Earlier</GtkLabel> },
            Default: {},
        };

        const earlier = { id: "earlier.stories.tsx", title: "Earlier", load: () => Promise.resolve(earlierModule) };
        const counter = { id: "counter.stories.tsx", title: "Counter", load: () => Promise.resolve(counterStories) };
        await act(() => catalog.load([earlier, counter]));
        expect(screen.getByName("count")).toHaveTextContent(/^3$/);
        expect(screen.getByName("storybook-story-earlier--default")).toBeVisible();
        await act(() => catalog.load([earlier]));
        expect(screen.queryByName("count")).toBeNull();
        expect(screen.getByName("earlier-story")).toBeVisible();
        await act(() => catalog.load([earlier, counter]));
        expect(screen.queryByName("earlier-story")).toBeNull();
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
    });

    it("returns to the open story once its file loads again", async () => {
        const catalog = new StoryCatalog();
        const selections: string[] = [];

        const source = (title: string, load?: () => Promise<unknown>) => ({
            id: `${title}.stories.tsx`,
            title,
            load:
                load ??
                (() =>
                    Promise.resolve({ default: { render: () => <GtkLabel>{title} preview</GtkLabel> }, Default: {} })),
        });

        const broken = source("Label", () => Promise.reject(new SyntaxError("Unexpected token")));
        await catalog.load([source("Button"), source("Label")]);

        await render(
            <Storybook
                catalog={catalog}
                onStorySelected={(id) => {
                    selections.push(id);
                }}
            />,
            { container: rootElement },
        );

        await userEvent.click(screen.getByName("storybook-story-label--default"));
        await act(() => expect(catalog.load([source("Button"), broken])).rejects.toThrow());
        expect(screen.getByText("Button preview")).toBeVisible();
        await act(() => catalog.load([source("Button"), source("Label")]));
        expect(screen.getByText("Label preview")).toBeVisible();
        expect(selections).toEqual(["button--default", "label--default"]);
    });

    it("preserves application and parent window context and dismisses owned dialogs on unmount", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "presentation.stories.tsx",
                title: "Presentation",
                load: () =>
                    Promise.resolve({ default: { title: "Presentation", component: Presentation }, Default: {} }),
            },
        ]);

        const result = await showExplorer(catalog);
        expect(screen.getByName("story-application")).toHaveTextContent("org.gtkx.Storybook");
        expect(screen.getByName("story-parent")).toHaveTextContent("GTKX Storybook");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open dialog" }));
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Close dialog" })).toBeVisible();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Close dialog" }));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open dialog" }));
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Close dialog" })).toBeVisible();
        await result.unmount();
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Close dialog" })).toBeNull();
        expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "GTKX Storybook" })).toBeNull();
    });

    it("owns window story presentation and destroys old windows when switching", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "windows.stories.tsx",
                title: "Windows",
                load: () =>
                    Promise.resolve({
                        default: { title: "Windows" },
                        First: {
                            parameters: { gtkx: { preview: "window" } },
                            render: () => (
                                <AdwWindow title="Story window">
                                    <GtkLabel>Window content</GtkLabel>
                                </AdwWindow>
                            ),
                        },
                        Second: { render: () => <GtkLabel>Embedded content</GtkLabel> },
                    }),
            },
        ]);

        const result = await showExplorer(catalog);
        const window = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Story window" });
        const explorer = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "GTKX Storybook" });
        expect(window).toBeVisible();

        if (!(window instanceof Gtk.Window) || !(explorer instanceof Gtk.Window)) {
            throw new TypeError("Expected story windows");
        }

        expect(window.getApplication()).toBe(explorer.getApplication());
        expect(window.getTransientFor()).toBe(explorer);
        await userEvent.click(screen.getByName("storybook-story-windows--second"));
        expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Story window" })).toBeNull();
        await userEvent.click(screen.getByName("storybook-story-windows--first"));
        expect(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Story window" })).toBeVisible();
        await result.unmount();
        expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Story window" })).toBeNull();
    });

    it("gives an application a story renders an ID of its own each time the story opens", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "app.stories.tsx",
                title: "App",
                load: () =>
                    Promise.resolve({
                        default: { title: "App" },
                        Whole: {
                            parameters: { gtkx: { preview: "window" } },
                            render: () => (
                                <AdwApplication>
                                    <AdwApplicationWindow title="Whole app">
                                        <Presentation />
                                    </AdwApplicationWindow>
                                </AdwApplication>
                            ),
                        },
                        Part: { render: () => <GtkLabel>Embedded content</GtkLabel> },
                    }),
            },
        ]);

        await render(<Storybook catalog={catalog} applicationId={applicationId} />, { container: rootElement });

        const expectOwnApplication = async () => {
            expect(await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Whole app" })).toBeVisible();
            expect(screen.getByName("story-application")).toHaveTextContent(`${applicationId}.`);
        };

        await expectOwnApplication();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reset story" }));
        await expectOwnApplication();
        await userEvent.click(screen.getByName("storybook-story-app--part"));
        expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Whole app" })).toBeNull();
        await userEvent.click(screen.getByName("storybook-story-app--whole"));
        await expectOwnApplication();
    });

    it("scrolls content stories larger than the explorer window while requesting their natural size", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "large.stories.tsx",
                title: "Large",
                load: () =>
                    Promise.resolve({
                        default: { title: "Large" },
                        Form: {
                            render: () => (
                                <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={4000} heightRequest={4000}>
                                    <GtkButton label="Save" vexpand valign={Gtk.Align.END} />
                                </GtkBox>
                            ),
                        },
                    }),
            },
        ]);

        await showExplorer(catalog);
        const explorer = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "GTKX Storybook" });
        const [minimumWidth, naturalWidth] = explorer.measure(Gtk.Orientation.HORIZONTAL, -1);
        const [minimumHeight, naturalHeight] = explorer.measure(Gtk.Orientation.VERTICAL, -1);
        expect(minimumWidth).toBeLessThan(4000);
        expect(minimumHeight).toBeLessThan(4000);
        expect(naturalWidth).toBeGreaterThan(4000);
        expect(naturalHeight).toBeGreaterThan(4000);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));
    });

    it("announces a story that fails to render", async () => {
        const catalog = new StoryCatalog();

        const Reading = ({ unit, step }: { unit: string; step: number }): ReactNode => {
            if (unit !== "") {
                throw new Error(`Unknown unit ${unit}`);
            }

            return <GtkLabel name="reading">{String(step)}</GtkLabel>;
        };

        await catalog.load([
            {
                id: "reading.stories.tsx",
                title: "Reading",
                load: () =>
                    Promise.resolve({
                        default: {
                            title: "Reading",
                            component: Reading,
                            args: { unit: "", step: 1 },
                            argTypes: { unit: { control: "text" }, step: { control: "number" } },
                        },
                        Default: {},
                    }),
            },
        ]);

        await showExplorer(catalog);
        const explorer = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "GTKX Storybook", as: Gtk.Window });
        const announce = vi.spyOn(explorer, "announce");
        const messages = () => announce.mock.calls.map(([message]) => message);
        const step = within(screen.getByName("storybook-control-step")).getByRole(Gtk.AccessibleRole.SPIN_BUTTON);
        await userEvent.keyboard(step, "{ArrowUp}");
        expect(messages()).toEqual([]);
        await userEvent.type(screen.getByName("storybook-control-unit"), "K");
        expect(messages()).toEqual([expect.stringContaining("Unknown unit K")]);
        await userEvent.clear(screen.getByName("storybook-control-unit"));
        expect(screen.getByName("reading")).toHaveTextContent(/^2$/);
        expect(messages()).toHaveLength(1);
        await userEvent.type(screen.getByName("storybook-control-unit"), "K");
        expect(messages()).toHaveLength(2);
    });

    it("announces story files that fail to load", async () => {
        const catalog = await loadCounter();
        await showExplorer(catalog);
        const explorer = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "GTKX Storybook", as: Gtk.Window });
        const announce = vi.spyOn(explorer, "announce");

        const broken = {
            id: "broken.stories.tsx",
            title: "Broken",
            load: () => Promise.reject(new SyntaxError("Unexpected token\n2 | export")),
        };

        await act(() => expect(catalog.load([broken])).rejects.toThrow());
        await act(() => expect(catalog.load([broken])).rejects.toThrow());

        expect(announce.mock.calls).toEqual([
            [expect.stringMatching(/broken\.stories\.tsx.*Unexpected token$/), expect.anything()],
        ]);
    });

    it("keeps navigation usable after a selected story throws during rendering", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "recovery.stories.tsx",
                title: "Recovery",
                load: () =>
                    Promise.resolve({
                        default: { title: "Recovery" },
                        Healthy: { render: () => <GtkLabel name="healthy-story">Healthy</GtkLabel> },
                        Broken: {
                            render: (): ReactNode => {
                                throw new Error("Broken story");
                            },
                        },
                    }),
            },
        ]);

        await showExplorer(catalog);
        await userEvent.click(screen.getByName("storybook-story-recovery--broken"));
        expect(await screen.findByName("storybook-preview-error")).toBeVisible();
        await userEvent.click(screen.getByName("storybook-story-recovery--healthy"));
        expect(screen.getByName("healthy-story")).toBeVisible();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reset story" }));
        expect(screen.getByName("healthy-story")).toBeVisible();
    });
});
