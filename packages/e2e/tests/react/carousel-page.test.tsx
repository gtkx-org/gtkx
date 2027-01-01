import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwCarousel, type AdwCarouselProps, AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";

type SlidesProps = Pick<AdwCarouselProps, "page" | "onPageChanged" | "revealDuration"> & { names?: string[] };

const NAMES = ["a", "b", "c", "d"];
const ANIMATED = { areAnimationsEnabled: true };
const carouselRef = createRef<Adw.Carousel>();

const Slides = ({ names = NAMES, ...props }: SlidesProps): ReactNode => (
    <AdwCarousel ref={carouselRef} focusable {...props}>
        {names.map((name) => (
            <GtkLabel key={name} label={name} hexpand />
        ))}
    </AdwCarousel>
);

const SlidesWindow = (props: SlidesProps): ReactNode => (
    <AdwWindow defaultWidth={300} defaultHeight={200}>
        <Slides {...props} />
    </AdwWindow>
);

const getCarousel = (): Adw.Carousel => {
    if (carouselRef.current === null) {
        throw new Error("The carousel was not mounted");
    }

    return carouselRef.current;
};

const paint = async (): Promise<void> => {
    await act(
        () =>
            new Promise<void>((resolve) => {
                getCarousel()
                    .getFrameClock()
                    ?.once("after-paint", () => {
                        resolve();
                    });

                getCarousel().queueDraw();
            }),
    );
};

const getShownName = (): string | null => {
    const position = getCarousel().getPosition();
    const page = Number.isInteger(position) ? getCarousel().getNthPage(position) : null;

    return page instanceof Gtk.Label ? page.getLabel() : null;
};

const expectShown = async (name: string): Promise<void> => {
    await paint();

    await waitFor(() => {
        expect(getShownName()).toBe(name);
    });

    await paint();
    expect(getShownName()).toBe(name);
};

const watchTransition = (): (() => boolean) => {
    let isSeen = false;
    const carousel = getCarousel();

    carousel.on("notify::position", () => {
        isSeen ||= !Number.isInteger(carousel.getPosition());
    });

    return () => isSeen;
};

const waitForFrames = (isReached: () => boolean, frames: number): Promise<void> =>
    new Promise((resolve) => {
        let remaining = frames;

        getCarousel().addTickCallback(() => {
            if (!isReached()) {
                return true;
            }

            if (remaining === 0) {
                resolve();

                return false;
            }

            remaining -= 1;

            return true;
        });
    });

const turnPage = async (direction: "Down" | "Up"): Promise<void> => {
    await userEvent.keyboard(getCarousel(), `{Page${direction}}`);
};

describe("carousel page", () => {
    it.each([
        { place: "a new window", open: () => render(<SlidesWindow page={2} />, ANIMATED) },
        {
            place: "a window already on screen",
            open: async () => {
                const window = (children: ReactNode) => (
                    <AdwWindow defaultWidth={300} defaultHeight={200}>
                        <GtkBox>{children}</GtkBox>
                    </AdwWindow>
                );

                const { rerender } = await render(window(null), ANIMATED);
                await rerender(window(<Slides page={2} />));
            },
        },
    ])("opens at the page without a transition in $place", async ({ open }) => {
        await open();
        const isMoving = watchTransition();
        await expectShown("c");
        expect(isMoving()).toBe(false);
    });

    it("scrolls to a new page with a transition, without reporting it", async () => {
        const onPageChanged = vi.fn();
        const { rerender } = await render(<SlidesWindow page={0} onPageChanged={onPageChanged} />, ANIMATED);
        await expectShown("a");
        const isMoving = watchTransition();
        await rerender(<SlidesWindow page={2} onPageChanged={onPageChanged} />);
        await expectShown("c");
        expect(isMoving()).toBe(true);
        expect(onPageChanged).not.toHaveBeenCalled();
    });

    it("ends at the last of several pages rendered in turn", async () => {
        const { rerender } = await render(<SlidesWindow page={0} />, ANIMATED);
        await expectShown("a");
        await rerender(<SlidesWindow page={3} />);

        await waitFor(() => {
            expect(getCarousel().getPosition()).toBeGreaterThan(0);
        });

        await rerender(<SlidesWindow page={1} />);
        await rerender(<SlidesWindow page={2} />);
        await expectShown("c");
    });

    it.each([0, 1, 2, 3, 4, 5, 6])("goes on to a page rendered %i frames before a transition ends", async (frames) => {
        const onPageChanged = vi.fn();
        const { rerender } = await render(<SlidesWindow page={0} onPageChanged={onPageChanged} />, ANIMATED);
        await expectShown("a");
        await rerender(<SlidesWindow page={1} onPageChanged={onPageChanged} />);
        await waitForFrames(() => getCarousel().getPosition() > 0.99, frames);
        await rerender(<SlidesWindow page={2} onPageChanged={onPageChanged} />);
        await expectShown("c");
        expect(onPageChanged).not.toHaveBeenCalled();
    });

    it.each([
        { change: "one is added before it", names: ["x", "a", "b", "c", "d"], shown: "a" },
        { change: "it leaves", names: ["a", "c", "d"], shown: "c" },
        { change: "they are reordered", names: ["d", "c", "b", "a"], shown: "c" },
        { change: "all are replaced", names: ["x", "y", "z"], shown: "y" },
    ])("shows the page at the index without a transition when $change", async ({ names, shown }) => {
        const { rerender } = await render(<SlidesWindow page={1} />, ANIMATED);
        await expectShown("b");
        const isMoving = watchTransition();
        await rerender(<SlidesWindow page={1} names={names} />);
        await expectShown(shown);
        expect(isMoving()).toBe(false);
    });

    it("keeps showing a page whose index changes with it", async () => {
        const { rerender } = await render(<SlidesWindow page={2} />, ANIMATED);
        await expectShown("c");
        await rerender(<SlidesWindow page={1} names={["b", "c", "d", "e"]} />);
        await expectShown("c");
    });

    it("waits for a page that no commit has added yet", async () => {
        const { rerender } = await render(<SlidesWindow page={4} />);
        await expectShown("a");
        await rerender(<SlidesWindow page={4} names={[...NAMES, "e"]} />);
        await expectShown("e");
    });

    it("throws for an index that is not a whole number", async () => {
        await expect(render(<SlidesWindow page={0.5} />)).rejects.toThrow();
    });

    it.each([true, false])("follows the user when the handler renders the page, animated: %s", async (isAnimated) => {
        const onPageChanged = vi.fn();

        const Show = (): ReactNode => {
            const [index, setIndex] = useState(0);

            return (
                <SlidesWindow
                    page={index}
                    onPageChanged={(page) => {
                        onPageChanged(page);
                        setIndex(page);
                    }}
                />
            );
        };

        await render(<Show />, { areAnimationsEnabled: isAnimated });
        await expectShown("a");
        await turnPage("Down");
        await expectShown("b");
        expect(onPageChanged.mock.calls).toEqual([[1]]);
    });

    it.each([true, false])("scrolls back when the handler ignores the user, animated: %s", async (isAnimated) => {
        const onPageChanged = vi.fn();
        await render(<SlidesWindow page={1} onPageChanged={onPageChanged} />, { areAnimationsEnabled: isAnimated });
        await expectShown("b");
        await turnPage("Down");

        await waitFor(() => {
            expect(onPageChanged).toHaveBeenCalled();
        });

        await expectShown("b");
        expect(onPageChanged.mock.calls).toEqual([[2, getCarousel()]]);
    });

    it("leaves the user's scroll alone when the app renders on its way", async () => {
        const onPageChanged = vi.fn();
        const { rerender } = await render(<SlidesWindow page={0} onPageChanged={onPageChanged} />, ANIMATED);
        await expectShown("a");
        await turnPage("Down");

        await waitFor(() => {
            expect(getCarousel().getPosition()).toBeGreaterThan(0);
        });

        await rerender(<SlidesWindow page={0} onPageChanged={onPageChanged} />);

        await waitFor(() => {
            expect(onPageChanged).toHaveBeenCalledWith(1, getCarousel());
        });
    });

    it("leaves the carousel to the user while the prop is absent", async () => {
        const onPageChanged = vi.fn();
        const { rerender } = await render(<SlidesWindow page={2} />);
        await expectShown("c");
        await rerender(<SlidesWindow onPageChanged={onPageChanged} />);
        await turnPage("Down");
        await expectShown("d");
        expect(onPageChanged).toHaveBeenCalledExactlyOnceWith(3, getCarousel());
        await rerender(<SlidesWindow page={2} onPageChanged={onPageChanged} />);
        await expectShown("c");
    });

    it("keeps the page when every page leaves and others come", async () => {
        const { rerender } = await render(<SlidesWindow page={1} />);
        await expectShown("b");
        await rerender(<SlidesWindow page={1} names={[]} />);
        await paint();
        expect(screen.queryByText("b")).toBeNull();
        await rerender(<SlidesWindow page={1} names={["x", "y", "z"]} />);
        await expectShown("y");
    });

    it.each([
        { page: 1, isAnimated: true },
        { page: 1, isAnimated: false },
        { page: undefined, isAnimated: true },
        { page: undefined, isAnimated: false },
    ])("keeps the user's page when the handler of $page swaps the others, animated: $isAnimated", async (row) => {
        const Endless = (): ReactNode => {
            const [first, setFirst] = useState(0);

            return (
                <SlidesWindow
                    page={row.page}
                    names={[0, 1, 2].map((offset) => String(first + offset))}
                    onPageChanged={(index) => {
                        setFirst(first + index - 1);
                    }}
                />
            );
        };

        await render(<Endless />, { areAnimationsEnabled: row.isAnimated });
        await expectShown(row.page === undefined ? "0" : "1");
        await turnPage("Down");
        await expectShown(row.page === undefined ? "1" : "2");
        await turnPage("Down");
        await expectShown(row.page === undefined ? "2" : "3");
        await turnPage("Up");
        await expectShown(row.page === undefined ? "1" : "2");
    });

    it("shows a page added at the index while it is revealed", async () => {
        const { rerender } = await render(<SlidesWindow page={1} revealDuration={600} />, ANIMATED);
        await expectShown("b");
        await rerender(<SlidesWindow page={1} revealDuration={600} names={["a", "x", "b", "c", "d"]} />);
        await expectShown("x");
    });

    it("shows a page added at the end while it is revealed", async () => {
        const { rerender } = await render(<SlidesWindow page={1} revealDuration={600} />, ANIMATED);
        await expectShown("b");
        await rerender(<SlidesWindow page={4} revealDuration={600} names={[...NAMES, "e"]} />);
        await expectShown("e");
    });
});

describe.runIf(future.v3UseGlitter)("carousel page on Glitter", () => {
    it("does not pass the page it scrolls to when pages are added before it", async () => {
        const { rerender } = await render(<SlidesWindow page={2} />, ANIMATED);
        await expectShown("c");
        await rerender(<SlidesWindow />);
        const distances: number[] = [];
        const carousel = getCarousel();

        carousel.on("notify::position", () => {
            const [, bounds] = screen.getByText("b").computeBounds(carousel);
            distances.push(-bounds.getX() / carousel.getWidth());
        });

        await turnPage("Up");

        await waitFor(() => {
            expect(carousel.getPosition()).toBeLessThan(2);
        });

        await rerender(<SlidesWindow names={["u", "v", "w", "x", "y", "z", ...NAMES]} />);
        await expectShown("b");
        expect(Math.min(...distances)).toBeGreaterThan(-0.1);
    });

    it("shows the page that Tab moves the focus to", async () => {
        await render(
            <AdwWindow defaultWidth={300} defaultHeight={200}>
                <AdwCarousel ref={carouselRef}>
                    {NAMES.map((name) => (
                        <GtkButton key={name} label={name} hexpand />
                    ))}
                </AdwCarousel>
            </AdwWindow>,
        );

        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "a" }).grabFocus();
        await userEvent.tab(getCarousel());
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "b" })).toHaveFocus();

        await waitFor(() => {
            expect(getCarousel().getPosition()).toBe(1);
        });
    });
});
