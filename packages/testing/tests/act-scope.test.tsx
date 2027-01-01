import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkEventControllerKey,
    GtkGestureClick,
    GtkLabel,
    GtkSearchEntry,
} from "@gtkx/jsx/gtk";
import { act, fireEvent, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { type ReactNode, startTransition, Suspense, use, useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Schedule = (update: () => void) => void;

const MESSAGE_COUNT = 50;

const SCHEDULES: [string, Schedule][] = [
    [
        "a promise",
        (update) => {
            void Promise.resolve().then(update);
        },
    ],
    [
        "a timer",
        (update) => {
            setTimeout(update, 0);
        },
    ],
];

const Exporter = (): ReactNode => {
    const isStopped = useRef(false);
    const [page, setPage] = useState(0);

    const start = async (): Promise<void> => {
        for (let next = 1; !isStopped.current; next += 1) {
            setPage(next);
            await setImmediate();
        }

        setPage(0);
    };

    useEffect(
        () => () => {
            isStopped.current = true;
        },
        [],
    );

    return (
        <GtkBox>
            <GtkButton label="Export" onClicked={() => void start()} />
            <GtkButton
                label="Stop"
                onClicked={() => {
                    isStopped.current = true;
                }}
            />
            <GtkLabel>{page === 0 ? "Idle" : "Exporting"}</GtkLabel>
        </GtkBox>
    );
};

const Clock = (): ReactNode => {
    const [ticks, setTicks] = useState(0);

    useEffect(() => {
        const timer = setInterval(() => {
            setTicks((count) => count + 1);
        }, 1);

        return () => {
            clearInterval(timer);
        };
    }, []);

    return <GtkLabel name="clock" label={String(ticks)} />;
};

const loadMessage = (id: number, loadingTime: number): Promise<string> =>
    new Promise((resolve) => {
        setTimeout(resolve, loadingTime, `Message ${String(id)}`);
    });

const Message = ({ text }: { text: Promise<string> }): ReactNode => <GtkLabel label={use(text)} />;

const Inbox = ({
    schedule,
    getLoadingTime,
}: {
    schedule: Schedule;
    getLoadingTime: (id: number) => number;
}): ReactNode => {
    const [messages, setMessages] = useState<Promise<string>[]>([]);

    return (
        <GtkBox>
            <GtkButton
                label="Open"
                onClicked={() => {
                    const loading = Array.from({ length: MESSAGE_COUNT }, (_, id) =>
                        loadMessage(id, getLoadingTime(id)),
                    );

                    schedule(() => {
                        setMessages(loading);
                    });
                }}
            />
            <Suspense fallback={<GtkLabel label="Loading" />}>
                {messages.map((text, id) => (
                    <Message key={id} text={text} />
                ))}
            </Suspense>
        </GtkBox>
    );
};

const readClock = (): number => Number(screen.getByName("clock", { as: Gtk.Label }).getLabel());

const clickExport = (): Promise<void> =>
    userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Export" }));

const fireExport = (): Promise<void> =>
    fireEvent(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Export" }), "clicked");

const openInbox = (): Gtk.Accessible => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" });

const expectEveryMessage = async (): Promise<void> => {
    expect(await screen.findByText("Message 0")).toBeVisible();
    expect(screen.getByText(`Message ${String(MESSAGE_COUNT - 1)}`)).toBeVisible();
    expect(screen.queryByText("Loading")).toBeNull();
};

afterEach(() => {
    vi.restoreAllMocks();
});

describe("many components that suspend at once", () => {
    it.each([
        ["userEvent", () => userEvent.click(openInbox())],
        ["fireEvent", () => fireEvent(openInbox(), "clicked")],
    ])("show their content after %s once their data arrives", async (_name, open) => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

        await render(
            <Inbox
                getLoadingTime={() => 20}
                schedule={(update) => {
                    update();
                }}
            />,
        );

        await open();
        await expectEveryMessage();
        expect(consoleError).not.toHaveBeenCalled();
    });

    it("show their content after a transition whose data arrives piece by piece", async () => {
        await render(<Inbox getLoadingTime={(id) => 5 + id * 2} schedule={startTransition} />);
        await userEvent.click(openInbox());
        await expectEveryMessage();
    });
});

describe("a handler that keeps setting state", () => {
    it.each([
        ["userEvent", clickExport],
        ["fireEvent", fireExport],
    ])("lets %s resolve while its work goes on, and a later click stops it", async (_name, startExport) => {
        await render(<Exporter />);
        await startExport();
        expect(screen.getByText("Exporting")).toBeDefined();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Stop" }));
        await expect(screen.findByText("Idle")).resolves.toBeDefined();
    });

    it("does not keep a helper from rejecting with the render error it caused", async () => {
        const failure = new Error("broken");

        const Breaker = (): ReactNode => {
            const [isBroken, setIsBroken] = useState(false);

            if (isBroken) {
                throw failure;
            }

            return (
                <GtkButton
                    label="Break"
                    onClicked={() => {
                        setIsBroken(true);
                    }}
                />
            );
        };

        await render(<Exporter />);
        await clickExport();
        await render(<Breaker />);

        await expect(userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Break" }))).rejects.toBe(
            failure,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Stop" }));
        await expect(screen.findByText("Idle")).resolves.toBeDefined();
    });

    it("lets render resolve while an effect of the tree does", async () => {
        const Spinner = (): ReactNode => {
            const [turn, setTurn] = useState(0);

            useEffect(() => {
                const handle = globalThis.setImmediate(() => {
                    setTurn(turn + 1);
                });

                return () => {
                    clearImmediate(handle);
                };
            }, [turn]);

            return <GtkLabel>{turn === 0 ? "Still" : "Turning"}</GtkLabel>;
        };

        await render(<Spinner />);
        expect(screen.getByText("Turning")).toBeDefined();
    });
});

describe("state set between two input events", () => {
    it.each(SCHEDULES)("is committed before a typed {Enter} when %s sets it", async (_name, schedule) => {
        const submits: string[] = [];

        const Form = (): ReactNode => {
            const [name, setName] = useState("");

            return (
                <GtkEntry
                    onChanged={(entry) => {
                        const text = entry.getText();

                        schedule(() => {
                            setName(text);
                        });
                    }}
                    onActivate={() => {
                        submits.push(name);
                    }}
                />
            );
        };

        await render(<Form />);
        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX);
        await userEvent.type(entry, "abc{Enter}");
        await userEvent.keyboard(entry, "d{Enter}");
        expect(submits).toEqual(["abc", "abcd"]);
    });

    it.each(SCHEDULES)("is committed before the next click or key when %s sets it", async (_name, schedule) => {
        const seen: number[] = [];

        const Counter = (): ReactNode => {
            const [count, setCount] = useState(0);

            const increment = (): true => {
                seen.push(count);

                schedule(() => {
                    setCount(count + 1);
                });

                return true;
            };

            return (
                <GtkBox
                    name="counter"
                    focusable
                    controllers={
                        <>
                            <GtkGestureClick onPressed={increment} />
                            <GtkEventControllerKey onKeyPressed={increment} />
                        </>
                    }
                />
            );
        };

        await render(<Counter />);
        const counter = screen.getByName("counter");
        await userEvent.dblClick(counter);
        await userEvent.keyboard(counter, "aa");
        expect(seen).toEqual([0, 1, 2, 3]);
    });

    it("includes the search-changed of a typed text before its {Enter}", async () => {
        const runs: string[] = [];

        const Palette = (): ReactNode => {
            const [query, setQuery] = useState("");

            return (
                <GtkSearchEntry
                    searchDelay={0}
                    onSearchChanged={(entry) => {
                        setQuery(entry.getText());
                    }}
                    onActivate={() => {
                        runs.push(query);
                    }}
                />
            );
        };

        await render(<Palette />);
        const entry = screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX);
        await userEvent.type(entry, "mark{Enter}");
        await userEvent.keyboard(entry, "s{Enter}");
        expect(runs).toEqual(["mark", "marks"]);
    });
});

describe("overlapping calls", () => {
    it("leave the act environment as they found it when they end out of order", async () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", undefined);

        try {
            await render(
                <GtkBox>
                    <Clock />
                    <GtkEntry />
                </GtkBox>,
            );

            const keys = userEvent.keyboard(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX), "{Shift}".repeat(5));
            await delay(1);
            const query = waitFor(() => screen.getByText("Absent"), { timeout: 500 }).catch(() => null);
            await Promise.all([keys, query]);
            await delay(20);
            expect(globalThis.IS_REACT_ACT_ENVIRONMENT).toBeUndefined();
            expect(consoleError).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("keep committing the updates of the app after two of them ran at once", async () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

        await render(
            <GtkBox>
                <Clock />
                <GtkEntry />
            </GtkBox>,
        );

        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });
        await Promise.all([userEvent.keyboard(entry, "aaa"), userEvent.keyboard(entry, "bbb")]);
        expect(entry.getText()).toHaveLength(6);
        const ticks = readClock();

        await waitFor(() => {
            expect(readClock()).toBeGreaterThan(ticks);
        });

        expect(consoleError).not.toHaveBeenCalled();
    });
});

describe("an act call that is not awaited", () => {
    it("shows React's warning", async () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const pending = act(async () => {
            await setImmediate();
        });

        await setImmediate();
        expect(consoleError).toHaveBeenCalled();
        await pending;
    });
});
