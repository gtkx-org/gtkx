import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import * as WebKit from "@gtkx/gi/webkit";
import { AdwLayout, AdwMultiLayoutView, AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import {
    GtkAssistant,
    GtkAssistantPage,
    GtkBox,
    GtkButton,
    GtkGrid,
    GtkGridLayoutChild,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
    GtkStack,
    GtkStackPage,
    GtkTextBuffer,
    GtkTextTag,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { WebKitSettings, WebKitWebView } from "@gtkx/jsx/webkit";
import { createPortal, rootElement, useProperty } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it } from "vitest";

const Probe = (): ReactNode => {
    const [settings, setSettings] = useState<WebKit.Settings | null>(null);
    const enabled = useProperty(settings, "enable2dCanvasAcceleration");

    return (
        <GtkBox>
            {createPortal(<WebKitSettings ref={setSettings} />, rootElement)}
            <GtkLabel label={`accel ${String(enabled)}`} />
            <GtkButton
                label="Disable acceleration"
                onClicked={() => {
                    settings?.setEnable2dCanvasAcceleration(false);
                }}
            />
        </GtkBox>
    );
};

describe("property names (digit segments)", () => {
    it("follows a property whose name kebab-casing cannot reconstruct", async () => {
        await render(<Probe />);
        await screen.findByText("accel true");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Disable acceleration" }));
        expect(await screen.findByText("accel false")).toBeVisible();
    });
});

describe("property notify values", () => {
    it("reads loading notifications whose camelCase accessor collides with a method in Strict Mode", async () => {
        const webViewRef = createRef<WebKit.WebView>();
        const values: (boolean | null)[] = [];
        const loaded = Promise.withResolvers<void>();
        const titled = Promise.withResolvers<void>();

        await render(
            <WebKitWebView
                ref={webViewRef}
                onNotifyIsLoading={(value) => {
                    values.push(value);

                    if (!value && values.includes(true)) {
                        loaded.resolve();
                    }
                }}
                onNotifyTitle={(title) => {
                    if (title === "Loaded") {
                        titled.resolve();
                    }
                }}
            />,
            { isReactStrictMode: true },
        );

        await act(() => {
            webViewRef.current?.loadUri("data:text/html,<title>Loaded</title>");
        });

        await Promise.all([loaded.promise, titled.promise]);
        expect(values).toContain(true);
        expect(values.at(-1)).toBe(false);
        expect(webViewRef.current?.getTitle()).toBe("Loaded");
    });
});

describe("unknown props", () => {
    it.each([
        { name: "a typo", props: { lable: "Typo" } },
        { name: "a C-style property name", props: { margin_top: 6 } },
        { name: "a prop from another toolkit", props: { className: "title" } },
    ])("rejects $name that the element does not have", async ({ props }) => {
        await expect(render(<GtkLabel label="Known" {...props} />)).rejects.toThrow();
    });

    it.each([
        { name: "an element", tree: (props: object) => <GtkLabel label="Known" {...props} /> },
        {
            name: "a stack page with no children",
            tree: (props: object) => (
                <GtkStack>
                    <GtkStackPage title="Welcome" {...props} />
                </GtkStack>
            ),
        },
        {
            name: "a stack page",
            tree: (props: object) => (
                <GtkStack>
                    <GtkStackPage title="Welcome" {...props}>
                        <GtkLabel label="Known" />
                    </GtkStackPage>
                </GtkStack>
            ),
        },
    ])("takes a value that React renders nothing for on $name as it takes null", async ({ tree }) => {
        const { rerender } = await render(tree({ badge: false }));

        for (const badge of [true, "", [], [null], null]) {
            await rerender(tree({ badge }));
        }

        await expect(rerender(tree({ badge: "New" }))).rejects.toThrow();
    });

    it("rejects an unknown prop added on a later render", async () => {
        const { rerender } = await render(<GtkLabel label="Known" />);
        await expect(rerender(<GtkLabel label="Known" {...{ wrapp: "word" }} />)).rejects.toThrow();
    });

    it.each([
        {
            name: "an element as the child of a stack page with no children",
            tree: () => (
                <GtkStack>
                    <GtkStackPage title="Welcome" {...{ child: <GtkLabel label="First step" /> }} />
                </GtkStack>
            ),
        },
        {
            name: "a widget as the child of a stack page",
            tree: () => (
                <GtkStack>
                    <GtkStackPage title="Welcome" {...{ child: new Gtk.Label({ label: "Other step" }) }}>
                        <GtkLabel label="First step" />
                    </GtkStackPage>
                </GtkStack>
            ),
        },
        {
            name: "a widget as the menu of a notebook page",
            tree: () => (
                <GtkNotebook>
                    <GtkNotebookPage tabLabel="Welcome" {...{ menu: new Gtk.Label({ label: "Menu" }) }}>
                        <GtkLabel label="First step" />
                    </GtkNotebookPage>
                </GtkNotebook>
            ),
        },
        {
            name: "an element as the content of a layout",
            tree: () => (
                <AdwMultiLayoutView>
                    <AdwLayout name="wide" {...{ content: <GtkLabel label="First step" /> }} />
                </AdwMultiLayoutView>
            ),
        },
        {
            name: "an element as the child widget of a grid layout child",
            tree: () => (
                <GtkGrid>
                    <GtkGridLayoutChild column={1} {...{ childWidget: <GtkLabel label="First step" /> }} />
                </GtkGrid>
            ),
        },
    ])("rejects $name, a construct-only prop of an object its container creates", async ({ tree }) => {
        await expect(render(tree())).rejects.toThrow();
    });

    it.each([
        {
            name: "a stack page",
            tree: () => (
                <GtkStack>
                    <GtkStackPage title="Welcome" {...{ bogus: 1 }} />
                </GtkStack>
            ),
        },
        {
            name: "an assistant page",
            tree: () =>
                createPortal(
                    <GtkAssistant>
                        <GtkAssistantPage title="Welcome" {...{ bogus: 1 }} />
                    </GtkAssistant>,
                    rootElement,
                ),
        },
        {
            name: "a tab page",
            tree: () => (
                <AdwTabView>
                    <AdwTabPage title="Welcome" {...{ bogus: 1 }} />
                </AdwTabView>
            ),
        },
    ])("rejects an unknown prop on $name with no children", async ({ tree }) => {
        await expect(render(tree())).rejects.toThrow();
    });

    it("rejects a handler for a signal that a stack page with no children does not have", async () => {
        await expect(
            render(
                <GtkStack>
                    <GtkStackPage title="Welcome" {...{ onBogus: () => {} }} />
                </GtkStack>,
            ),
        ).rejects.toThrow();
    });

    it("rejects a notify handler for a property the element does not have", async () => {
        await expect(render(<GtkLabel label="Known" {...{ onNotifyLable: () => {} }} />)).rejects.toThrow();
    });

    it("rejects a notify handler for a property the element does not have added on a later render", async () => {
        const { rerender } = await render(<GtkLabel label="Known" />);
        await expect(rerender(<GtkLabel label="Known" {...{ onNotifyWrapp: () => {} }} />)).rejects.toThrow();
    });

    it("accepts a notify handler for a property the element can only write", async () => {
        const tag = createRef<Gtk.TextTag>();

        await render(
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        <GtkTextTag ref={tag} name="highlight" background="yellow" onNotifyBackground={() => {}}>
                            Marked
                        </GtkTextTag>
                    </GtkTextBuffer>
                }
            />,
        );

        expect(tag.current?.backgroundSet).toBe(true);
    });

    it("rejects a notify handler for a property that a stack page with no children does not have", async () => {
        await expect(
            render(
                <GtkStack>
                    <GtkStackPage title="Welcome" {...{ onNotifyTitel: () => {} }} />
                </GtkStack>,
            ),
        ).rejects.toThrow();
    });

    it("rejects an unknown prop added to a stack page with no children on a later render", async () => {
        const page = (props: Record<string, unknown>) => (
            <GtkStack>
                <GtkStackPage title="Welcome" {...props} />
            </GtkStack>
        );

        const { rerender } = await render(page({}));
        await expect(rerender(page({ bogus: 1 }))).rejects.toThrow();
    });

    it("rejects the child of a stack page given as a prop on a later render", async () => {
        const page = (props: Record<string, unknown>) => (
            <GtkStack>
                <GtkStackPage title="Welcome" {...props} />
            </GtkStack>
        );

        const { rerender } = await render(page({}));
        await expect(rerender(page({ child: <GtkLabel label="First step" /> }))).rejects.toThrow();
    });
});
