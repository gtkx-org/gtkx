import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkApplication,
    GtkBox,
    GtkButton,
    GtkFlowBox,
    GtkLabel,
    GtkListBox,
    GtkMenuButton,
    GtkOverlay,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { createPortal, createRoot, flushSync, rootElement } from "@gtkx/react";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { queryObjects } from "node:v8";
import { Component, createRef, type ReactNode, startTransition, Suspense, use, useState } from "react";
import { describe, expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

type BoundaryProps = { fallback: ReactNode; children: ReactNode };

const CYCLES = 5;

const Broken = (): never => {
    throw new Error("The content is unavailable");
};

const Loaded = ({ data }: { data: Promise<string> }): ReactNode => <GtkLabel label={use(data)} />;

const block = (ms: number): void => {
    let now = performance.now();
    const end = now + ms;

    while (now < end) {
        now = performance.now();
    }
};

const SlowRow = (): ReactNode => {
    block(12);

    return <GtkLabel label="Row" />;
};

const Counter = (): ReactNode => {
    const [count, setCount] = useState(0);

    return (
        <GtkBox>
            <GtkButton
                label={String(count)}
                onClicked={() => {
                    setCount(count + 1);
                }}
            />
        </GtkBox>
    );
};

const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

const windowsTitled = (title: string): Gtk.Window[] =>
    Gtk.Window.listToplevels()
        .filter((widget) => widget instanceof Gtk.Window)
        .filter((window) => window.getTitle() === title);

const getVisibilities = (windows: Gtk.Window[]): boolean[] => windows.map((window) => window.getVisible());

const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, ms);
    });

const click = (label: string): void => {
    screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: label, as: Gtk.Button }).emit("clicked");
};

const countObjects = (type: new () => Gtk.Widget): number => queryObjects(type, { format: "count" });

const TransitionedWindow = ({ content }: { content: ReactNode }): ReactNode => {
    const [isOpen, setIsOpen] = useState(false);
    const [clicks, setClicks] = useState(0);

    return (
        <GtkBox>
            <GtkButton
                label="Open"
                onClicked={() => {
                    startTransition(() => {
                        setIsOpen(true);
                    });
                }}
            />
            <GtkButton
                label="Cancel"
                onClicked={() => {
                    setIsOpen(false);
                }}
            />
            <GtkButton
                label="Count"
                name={`count ${clicks}`}
                onClicked={() => {
                    setClicks((count) => count + 1);
                }}
            />
            {isOpen && (
                <>
                    <GtkWindow title="Transition" />
                    {content}
                </>
            )}
        </GtkBox>
    );
};

class Boundary extends Component<BoundaryProps, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? this.props.fallback : this.props.children;
    }
}

describe("the windows of a render React discards", () => {
    it("are destroyed when their content throws into an error boundary", async () => {
        const tree = (cycle: number): ReactNode => (
            <GtkWindow key={cycle} title="Boundary">
                <Boundary fallback={<GtkLabel label="Fallback" />}>
                    <Broken />
                </Boundary>
            </GtkWindow>
        );

        const { rerender } = await render(tree(0));

        for (let cycle = 1; cycle < CYCLES; cycle++) {
            await rerender(tree(cycle));
        }

        expect(getVisibilities(windowsTitled("Boundary"))).toEqual([true]);
    });

    it("are destroyed when the element refuses one of their props", async () => {
        await render(
            <GtkBox>
                <Boundary fallback={<GtkLabel label="Fallback" />}>
                    <GtkWindow title="Refused" {...untyped({ bogus: 1 })} />
                </Boundary>
            </GtkBox>,
        );

        expect(windowsTitled("Refused")).toEqual([]);
    });

    it("are destroyed when the fallback of the error boundary changes no widget", async () => {
        const tree = (isOpen: boolean): ReactNode => (
            <GtkBox>
                <Boundary fallback={null}>
                    {isOpen && (
                        <>
                            <GtkWindow title="Optional" />
                            <Broken />
                        </>
                    )}
                </Boundary>
            </GtkBox>
        );

        const { rerender } = await render(tree(false));
        await rerender(tree(true));
        expect(getVisibilities(windowsTitled("Optional"))).toEqual([]);
    });

    it("are destroyed once a transition that waited for data commits", async () => {
        const { promise, resolve } = Promise.withResolvers<string>();
        await render(<TransitionedWindow content={<Loaded data={promise} />} />);

        await act(() => {
            click("Open");
        });

        await act(() => {
            resolve("Ready");
        });

        await screen.findByText("Ready");
        expect(getVisibilities(windowsTitled("Transition"))).toEqual([true]);
    });

    it("are destroyed when the app gives up the transition", async () => {
        const { promise } = Promise.withResolvers<string>();
        await render(<TransitionedWindow content={<Loaded data={promise} />} />);

        await act(() => {
            click("Open");
        });

        await act(() => {
            click("Cancel");
        });

        expect(getVisibilities(windowsTitled("Transition"))).toEqual([]);
    });

    it("are destroyed when clicks interrupt the transition", async () => {
        await render(
            <TransitionedWindow
                content={Array.from({ length: 30 }, (_, i) => (
                    <SlowRow key={i} />
                ))}
            />,
        );

        click("Open");

        for (let clicks = 0; clicks < 3; clicks++) {
            await wait(60);
            click("Count");
        }

        await waitFor(
            () => {
                expect(getVisibilities(windowsTitled("Transition"))).toContain(true);
            },
            { timeout: 5000 },
        );

        expect(screen.getByName("count 3")).toBeDefined();
        expect(getVisibilities(windowsTitled("Transition"))).toEqual([true]);
    });

    it("do not join the application while their transition waits for data", async () => {
        const application = createRef<Gtk.Application>();
        const { promise } = Promise.withResolvers<string>();

        await render(
            <GtkApplication ref={application} applicationId="org.gtkx.discarded-windows">
                <GtkWindow title="Main">
                    <TransitionedWindow content={<Loaded data={promise} />} />
                </GtkWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        await screen.findByText("Open");

        await act(() => {
            click("Open");
        });

        expect(windowsTitled("Transition")).not.toEqual([]);
        expect(application.current?.getWindows()).toEqual(windowsTitled("Main"));
    });

    it("stay until React commits them when another root commits first", async () => {
        const first = Promise.withResolvers<string>();
        const { promise } = Promise.withResolvers<string>();
        const waiting = createRoot();
        const other = createRoot();

        try {
            waiting.render(
                <>
                    <Suspense fallback={<GtkWindow title="First loading" />}>
                        <GtkWindow title="First">
                            <Loaded data={first.promise} />
                        </GtkWindow>
                    </Suspense>
                    <Suspense fallback={<GtkWindow title="Second loading" />}>
                        <Loaded data={promise} />
                    </Suspense>
                </>,
            );

            await waitFor(() => {
                expect(getVisibilities(windowsTitled("Second loading"))).toEqual([true]);
            });

            first.resolve("Ready");

            await waitFor(
                () => {
                    expect(getVisibilities(windowsTitled("First"))).toEqual([false]);
                },
                { interval: 5 },
            );

            flushSync(() => {
                other.render(<GtkWindow title="Other" />);
            });

            expect(getVisibilities(windowsTitled("Other"))).toEqual([true]);

            await waitFor(() => {
                expect(getVisibilities(windowsTitled("First"))).toEqual([true]);
            });
        } finally {
            await act(() => {
                waiting.unmount();
                other.unmount();
            });
        }
    });

    it("stay when their render goes on to a portal into the root's own container", async () => {
        const container = new Gtk.Box();

        await render(
            <>
                <GtkWindow title="Beside" />
                {createPortal(<GtkLabel label="Portal" />, container)}
            </>,
            { container },
        );

        expect(getVisibilities(windowsTitled("Beside"))).toEqual([true]);
    });
});

describe("the widgets of a render React discards", () => {
    it.each<[string, () => ReactNode]>([
        [
            "a component that suspends",
            () => {
                const [data] = useState(() => wait(5).then(() => "Ready"));

                return (
                    <Suspense fallback={<GtkLabel label="Loading" />}>
                        <Counter />
                        <Loaded data={data} />
                    </Suspense>
                );
            },
        ],
        [
            "a component that throws into an error boundary",
            () => (
                <Boundary fallback={<GtkLabel label="Fallback" />}>
                    <Counter />
                    <Broken />
                </Boundary>
            ),
        ],
    ])("are not kept for each mount beside %s", async (_name, Page) => {
        const before = countObjects(Gtk.Button);
        const { rerender } = await render(<GtkBox />);

        for (let cycle = 0; cycle < CYCLES; cycle++) {
            await rerender(
                <GtkBox>
                    <Page key={cycle} />
                </GtkBox>,
            );

            await act(() => wait(10));
        }

        await rerender(<GtkBox />);
        await gcUntil(() => countObjects(Gtk.Button) - before < CYCLES, 10);
        expect(countObjects(Gtk.Button) - before).toBeLessThan(CYCLES);
    });
});

describe("a widget of a render React discards", () => {
    it.each<[string, new () => Gtk.Widget, ReactNode]>([
        ["a GtkOverlay with an overlay", Gtk.Overlay, <GtkOverlay key="overlay" overlay={<GtkLabel label="New" />} />],
        ["a GtkTextView", Gtk.TextView, <GtkTextView key="text" />],
        ["a GtkMenuButton", Gtk.MenuButton, <GtkMenuButton key="menu" />],
    ])("is freed: %s", async (_name, type, content) => {
        const pending = Promise.withResolvers<string>().promise;
        const before = countObjects(type);
        const { rerender } = await render(<GtkBox />);

        for (let cycle = 0; cycle < CYCLES; cycle++) {
            await rerender(
                <GtkBox>
                    <Suspense key={cycle} fallback={<GtkLabel label="Loading" />}>
                        <GtkBox>
                            <GtkBox>{content}</GtkBox>
                            <Loaded data={pending} />
                        </GtkBox>
                    </Suspense>
                </GtkBox>,
            );
        }

        await rerender(<GtkBox />);
        await gcUntil(() => countObjects(type) - before < CYCLES, 10);
        expect(countObjects(type) - before).toBeLessThan(CYCLES);
    });
});

describe("the implicit rows of a removed container", () => {
    it.each<[string, new () => Gtk.Widget, (children: ReactNode) => ReactNode]>([
        ["GtkFlowBox", Gtk.FlowBoxChild, (children) => <GtkFlowBox>{children}</GtkFlowBox>],
        ["GtkListBox", Gtk.ListBoxRow, (children) => <GtkListBox>{children}</GtkListBox>],
    ])("are freed with a %s", async (_name, row, renderContainer) => {
        const before = countObjects(row);
        const { rerender } = await render(<GtkBox>{renderContainer(<GtkBox />)}</GtkBox>);
        expect(countObjects(row)).toBeGreaterThan(before);
        await rerender(<GtkBox />);
        await gcUntil(() => countObjects(row) === before, 10);
        expect(countObjects(row)).toBe(before);
    });
});
