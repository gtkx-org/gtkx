import type { AdwMultiLayoutViewProps, AdwTabPageElementProps, AdwViewStackPagesProps } from "@gtkx/jsx/adw";
import type { NativeInstance } from "@gtkx/runtime";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import { AdwLayout, AdwMultiLayoutView, AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import { GThemedIcon } from "@gtkx/jsx/gio";
import { GtkBox, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

describe("lazy element props", () => {
    it("mounts, replaces and removes JSX icons on an adopted tab page", async () => {
        const page = createRef<Adw.TabPage>();
        const icon = createRef<Gio.ThemedIcon>();
        const indicator = createRef<Gio.ThemedIcon>();
        const app = (name: string | null) => (
            <AdwTabView>
                <AdwTabPage
                    ref={page}
                    title="Icons"
                    icon={name === null ? null : <GThemedIcon key={name} ref={icon} name={name} />}
                    indicatorIcon={
                        name === null ? null : (
                            <GThemedIcon key={name} ref={indicator} name="audio-volume-high-symbolic" />
                        )
                    }
                >
                    <GtkEntry text="Content" />
                </AdwTabPage>
            </AdwTabView>
        );
        const { rerender } = await render(app("document-new-symbolic"));
        const originalPage = page.current;
        const originalIcon = icon.current;
        expect(page.current?.getIcon()).toBe(icon.current);
        expect(page.current?.getIndicatorIcon()).toBe(indicator.current);
        expect(icon.current).not.toBeNull();
        await rerender(app("document-open-symbolic"));
        expect(page.current).toBe(originalPage);
        expect(icon.current).not.toBe(originalIcon);
        expect(page.current?.getIcon()).toBe(icon.current);
        expect(page.current?.getIndicatorIcon()).toBe(indicator.current);
        await rerender(app(null));
        expect(page.current?.getIcon()).toBeNull();
        expect(page.current?.getIndicatorIcon()).toBeNull();
        await rerender(app("document-new-symbolic"));
        expect(page.current?.getIcon()).toBe(icon.current);
        expect(page.current?.getIndicatorIcon()).toBe(indicator.current);
    });

    it("updates JSX icons after a native transfer without recreating the page", async () => {
        const source = createRef<Adw.TabView>();
        const target = createRef<Adw.TabView>();
        const page = createRef<Adw.TabPage>();
        const icon = createRef<Gio.ThemedIcon>();
        const app = (name: string) => (
            <GtkBox>
                <AdwTabView ref={source}>
                    <AdwTabPage ref={page} title="Transferred" icon={<GThemedIcon key={name} ref={icon} name={name} />}>
                        <GtkEntry text="Content" />
                    </AdwTabPage>
                </AdwTabView>
                <AdwTabView ref={target} />
            </GtkBox>
        );
        const { rerender } = await render(app("document-new-symbolic"));
        const originalPage = page.current;
        await act(() => {
            if (source.current && target.current && page.current)
                source.current.transferPage(page.current, target.current, 0);
        });
        await rerender(app("document-open-symbolic"));
        expect(target.current?.getNthPage(0)).toBe(originalPage);
        expect(originalPage?.getIcon()).toBe(icon.current);
        expect(icon.current?.getNames()).toContain("document-open-symbolic");
    });

    it("reattaches JSX props when a lazy page adopts a replacement child", async () => {
        const page = createRef<Adw.TabPage>();
        const icon = createRef<Gio.ThemedIcon>();
        const app = (version: number) => (
            <AdwTabView>
                <AdwTabPage
                    ref={page}
                    title="Replacement"
                    icon={<GThemedIcon ref={icon} name="document-new-symbolic" />}
                >
                    <GtkEntry key={version} text="Content" />
                </AdwTabPage>
            </AdwTabView>
        );
        const { rerender } = await render(app(0));
        const originalPage = page.current;
        const originalIcon = icon.current;
        await rerender(app(1));
        expect(page.current).not.toBe(originalPage);
        expect(icon.current).toBe(originalIcon);
        expect(page.current?.getIcon()).toBe(originalIcon);
    });
});

describe("props that hold an object a container creates for its child", () => {
    it("take an instance and no element", () => {
        expectTypeOf<AdwTabPageElementProps["parent"]>().toEqualTypeOf<
            NativeInstance<Adw.TabPage> | null | undefined
        >();
        expectTypeOf<AdwViewStackPagesProps["selectedPage"]>().toEqualTypeOf<
            NativeInstance<Adw.ViewStackPage> | undefined
        >();
        expectTypeOf<AdwMultiLayoutViewProps["layout"]>().toEqualTypeOf<NativeInstance<Adw.Layout> | undefined>();
    });

    it.each([
        {
            name: "a tab page element as the selected page",
            tree: () => (
                <AdwTabView
                    {...untyped({
                        selectedPage: (
                            <AdwTabPage title="General">
                                <GtkLabel label="General" />
                            </AdwTabPage>
                        ),
                    })}
                />
            ),
        },
        {
            name: "a tab page element without a child as the selected page",
            tree: () => <AdwTabView {...untyped({ selectedPage: <AdwTabPage title="General" /> })} />,
        },
        {
            name: "a widget element as the selected page",
            tree: () => <AdwTabView {...untyped({ selectedPage: <GtkLabel label="General" /> })} />,
        },
        {
            name: "a tab page element as the parent of a tab page",
            tree: () => (
                <AdwTabView>
                    <AdwTabPage
                        title="Duplicate"
                        {...untyped({
                            parent: (
                                <AdwTabPage title="General">
                                    <GtkLabel label="General" />
                                </AdwTabPage>
                            ),
                        })}
                    >
                        <GtkLabel label="Duplicate" />
                    </AdwTabPage>
                </AdwTabView>
            ),
        },
        {
            name: "a layout element as the layout of a multi-layout view",
            tree: () => (
                <AdwMultiLayoutView
                    {...untyped({
                        layout: (
                            <AdwLayout name="wide">
                                <GtkLabel label="Wide" />
                            </AdwLayout>
                        ),
                    })}
                />
            ),
        },
    ])("refuse $name without a critical", async ({ tree }) => {
        const criticals = await collectCriticals(async () => {
            await expect(render(tree())).rejects.toThrow();
        });

        expect(criticals).toEqual([]);
    });

    it("select the tab page whose instance the selected page prop holds", async () => {
        const view = createRef<Adw.TabView>();
        const advanced = createRef<Adw.TabPage>();
        const app = (selectedPage?: Adw.TabPage) => (
            <AdwTabView ref={view} selectedPage={selectedPage}>
                <AdwTabPage title="General">
                    <GtkLabel label="General" />
                </AdwTabPage>
                <AdwTabPage ref={advanced} title="Advanced">
                    <GtkLabel label="Advanced" />
                </AdwTabPage>
            </AdwTabView>
        );
        const { rerender } = await render(app());

        const criticals = await collectCriticals(() => rerender(app(advanced.current ?? undefined)));

        expect(criticals).toEqual([]);
        expect(view.current?.getSelectedPage()).toBe(advanced.current);
    });

    it("show the layout whose instance the layout prop holds", async () => {
        const view = createRef<Adw.MultiLayoutView>();
        const narrow = createRef<Adw.Layout>();
        const app = (layout?: Adw.Layout) => (
            <AdwMultiLayoutView
                ref={view}
                layout={layout}
                layouts={[
                    <AdwLayout key="wide" name="wide">
                        <GtkLabel label="Wide" />
                    </AdwLayout>,
                    <AdwLayout key="narrow" ref={narrow} name="narrow">
                        <GtkLabel label="Narrow" />
                    </AdwLayout>,
                ]}
            />
        );
        const { rerender } = await render(app());

        const criticals = await collectCriticals(() => rerender(app(narrow.current ?? undefined)));

        expect(criticals).toEqual([]);
        expect(view.current?.getLayoutName()).toBe("narrow");
    });
});
