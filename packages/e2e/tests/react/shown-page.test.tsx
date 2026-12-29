import type { ReactNode, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwCarousel,
    AdwPreferencesDialog,
    AdwPreferencesPage,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
    AdwViewStackPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkEntry, GtkLabel, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { createRef, useLayoutEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";

type OnShown = (name: string | null) => void;

type Container = {
    name: string;
    build: (names: string[], onShown: OnShown) => ReactNode;
    show: (name: string) => void;
    getShown: () => string | null;
};

const stackRef = createRef<Gtk.Stack>();
const viewStackRef = createRef<Adw.ViewStack>();
const groupRef = createRef<Adw.ToggleGroup>();
const dialogRef = createRef<Adw.PreferencesDialog>();
const carouselRef = createRef<Adw.Carousel>();

const CONTAINERS: Container[] = [
    {
        name: "GtkStack",
        build: (names, onShown) => (
            <GtkStack
                ref={stackRef}
                transitionType={Gtk.StackTransitionType.SLIDE_LEFT_RIGHT}
                onNotifyVisibleChildName={onShown}
            >
                {names.map((name) => (
                    <GtkStackPage key={name} name={name} title={name}>
                        <GtkLabel label={name} />
                    </GtkStackPage>
                ))}
            </GtkStack>
        ),
        show: (name) => {
            mounted(stackRef).setVisibleChildName(name);
        },
        getShown: () => mounted(stackRef).getVisibleChildName(),
    },
    {
        name: "AdwViewStack",
        build: (names, onShown) => (
            <AdwViewStack ref={viewStackRef} enableTransitions onNotifyVisibleChildName={onShown}>
                {names.map((name) => (
                    <AdwViewStackPage key={name} name={name} title={name}>
                        <GtkLabel label={name} />
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        ),
        show: (name) => {
            mounted(viewStackRef).setVisibleChildName(name);
        },
        getShown: () => mounted(viewStackRef).getVisibleChildName(),
    },
    {
        name: "AdwToggleGroup",
        build: (names, onShown) => (
            <AdwToggleGroup ref={groupRef} onNotifyActiveName={onShown}>
                {names.map((name) => (
                    <AdwToggle key={name} name={name} label={name} />
                ))}
            </AdwToggleGroup>
        ),
        show: (name) => {
            mounted(groupRef).setActiveName(name);
        },
        getShown: () => mounted(groupRef).getActiveName(),
    },
    {
        name: "AdwPreferencesDialog",
        build: (names, onShown) => (
            <AdwPreferencesDialog ref={dialogRef} onNotifyVisiblePageName={onShown}>
                {names.map((name) => (
                    <AdwPreferencesPage key={name} name={name} title={name} />
                ))}
            </AdwPreferencesDialog>
        ),
        show: (name) => {
            mounted(dialogRef).setVisiblePageName(name);
        },
        getShown: () => mounted(dialogRef).getVisiblePageName(),
    },
];

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("The container was not mounted");
    }

    return ref.current;
};

const buildCarousel = (names: string[]): ReactNode => (
    <AdwWindow defaultWidth={300} defaultHeight={200}>
        <AdwCarousel ref={carouselRef}>
            {names.map((name) => (
                <GtkLabel key={name} label={name} hexpand />
            ))}
        </AdwCarousel>
    </AdwWindow>
);

const paint = async (): Promise<void> => {
    await act(
        () =>
            new Promise<void>((resolve) => {
                const clock = mounted(carouselRef).getFrameClock();

                if (clock === null) {
                    throw new Error("The carousel is not in a window");
                }

                clock.once("after-paint", () => {
                    resolve();
                });

                mounted(carouselRef).queueDraw();
            }),
    );
};

const getCarouselPage = (): string => {
    const carousel = mounted(carouselRef);
    const page = carousel.getNthPage(carousel.getPosition());

    return page instanceof Gtk.Label ? page.getLabel() : "";
};

describe("render - shown page", () => {
    describe.each(CONTAINERS)("$name", ({ build, show, getShown }) => {
        it.each([
            { change: "a page is added before it", from: ["b", "c", "d"], to: ["a", "b", "c", "d"] },
            { change: "it moves before the others", from: ["b", "c", "d"], to: ["c", "b", "d"] },
            { change: "the others move", from: ["b", "c", "d"], to: ["d", "b", "c"] },
            { change: "the page before it leaves", from: ["b", "c", "d"], to: ["a", "c", "d"] },
        ])("keeps showing its page when $change", async ({ from, to }) => {
            const onShown = vi.fn<OnShown>();
            const { rerender } = await renderChildren(from, (names) => build(names, onShown));
            show("c");
            onShown.mockClear();
            await rerender(to);
            expect(getShown()).toBe("c");
            expect(onShown).not.toHaveBeenCalled();
        });
    });

    it("keeps the focus in the page it shows when a page is added before it", async () => {
        const build = (names: string[]): ReactNode => (
            <GtkStack ref={stackRef}>
                {names.map((name) => (
                    <GtkStackPage key={name} name={name}>
                        <GtkEntry accessibleLabel={name} />
                    </GtkStackPage>
                ))}
            </GtkStack>
        );

        const { rerender } = await renderChildren(["b", "c"], build);

        await act(() => {
            mounted(stackRef).setVisibleChildName("c");
        });

        await userEvent.type(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "c" }), "Draft");
        await rerender(["a", "b", "c"]);
        await userEvent.keyboard(" text");
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "c" })).toHaveValue("Draft text");
    });
});

describe("render - AdwCarousel order", () => {
    it.each([
        { change: "it moves to the front", shown: 2, to: ["c", "a", "b", "d"] },
        { change: "it moves to the end", shown: 1, to: ["a", "c", "d", "b"] },
        { change: "another page moves over it", shown: 2, to: ["b", "c", "d", "a"] },
        { change: "the order is reversed", shown: 3, to: ["d", "c", "b", "a"] },
        { change: "a page is added while it moves", shown: 2, to: ["x", "c", "a", "b", "d"] },
        { change: "a page leaves while it moves", shown: 2, to: ["c", "b", "d"] },
    ])("keeps showing its page when $change", async ({ shown, to }) => {
        const names = ["a", "b", "c", "d"];
        const { rerender } = await renderChildren(names, buildCarousel);
        await paint();
        mounted(carouselRef).scrollTo(mounted(carouselRef).getNthPage(shown), false);
        await paint();
        expect(getCarouselPage()).toBe(names[shown]);
        await rerender(to);
        await paint();
        await paint();
        expect(getCarouselPage()).toBe(names[shown]);
    });

    it.each([
        { moment: "before its first frame", position: 0 },
        { moment: "on its way", position: 0.1 },
    ])("finishes a scroll that a reorder interrupts $moment", async ({ position }) => {
        const { rerender } = await renderChildren(["a", "b", "c", "d"], buildCarousel, { areAnimationsEnabled: true });
        await paint();
        const carousel = mounted(carouselRef);
        carousel.scrollTo(carousel.getNthPage(3), true);

        await waitFor(() => {
            expect(carousel.getPosition()).toBeGreaterThanOrEqual(position);
        });

        await rerender(["d", "c", "b", "a"]);

        await waitFor(() => {
            expect(carousel.getPosition()).toBe(0);
        });

        await paint();
        expect(getCarouselPage()).toBe("d");
    });

    it("shows the first page of an order set before it is laid out", async () => {
        const Pages = (): ReactNode => {
            const [names, setNames] = useState(["a", "b"]);

            useLayoutEffect(() => {
                setNames(["b", "a"]);
            }, []);

            return buildCarousel(names);
        };

        await render(<Pages />);
        await paint();
        await paint();
        expect(getCarouselPage()).toBe("b");
    });
});
