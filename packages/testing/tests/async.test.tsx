import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow, AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkLabel, GtkListBox, GtkWindow } from "@gtkx/jsx/gtk";
import { act, findByText, render, screen, userEvent, waitFor, waitForElementToBeRemoved, within } from "@gtkx/testing";
import { clearTimeout as cancel, setTimeout as schedule } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { type ReactElement, useEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import { afterEach, describe, expect, it, vi } from "vitest";

type FakeTimerOptions = Parameters<typeof vi.useFakeTimers>[0];

const TEST_TIMEOUT = 5000;
const DEBOUNCE_MS = 200;
const CLOSE_MS = 100;

const failingCallback = (): never => {
    throw new Error("Never succeeds");
};

const DebouncedLabel = () => {
    const [text, setText] = useState("Pending");

    useEffect(() => {
        const handle = setTimeout(() => {
            setText("Settled");
        }, DEBOUNCE_MS);

        return () => {
            clearTimeout(handle);
        };
    }, []);

    return <GtkLabel>{text}</GtkLabel>;
};

const createDynamicComponent = (removableContent: ReactNode) => () => {
    const [isLabelShown, setIsLabelShown] = useState(true);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Remove"
                onClicked={() => {
                    setIsLabelShown(false);
                }}
            />
            {isLabelShown && removableContent}
        </GtkBox>
    );
};

const renderRemovable = async (removableContent: ReactNode): Promise<Gtk.Widget> => {
    const DynamicComponent = createDynamicComponent(removableContent);
    await render(<DynamicComponent />);

    return screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Remove" });
};

const SaveAndClose = ({ children }: { children: (save: ReactElement) => ReactElement }): ReactNode => {
    const [isOpen, setIsOpen] = useState(true);

    const save = (
        <GtkButton
            label="Save"
            onClicked={() => {
                setTimeout(() => {
                    setIsOpen(false);
                }, CLOSE_MS);
            }}
        />
    );

    return isOpen && children(save);
};

const getSave = (): Gtk.Accessible => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });

const renderClosing = async (
    role: Gtk.AccessibleRole,
    children: (save: ReactElement) => ReactElement,
): Promise<Gtk.Accessible> => {
    await render(<SaveAndClose>{children}</SaveAndClose>);

    return screen.getByRole(role, { name: "Editor" });
};

const renderWindow = (): Promise<Gtk.Accessible> =>
    renderClosing(Gtk.AccessibleRole.WINDOW, (save) => <GtkWindow title="Editor">{save}</GtkWindow>);

const renderDialog = (): Promise<Gtk.Accessible> =>
    renderClosing(Gtk.AccessibleRole.ALERT_DIALOG, (save) => <AdwAlertDialog heading="Editor">{save}</AdwAlertDialog>);

const waitForRemovalOfAbsentTarget = async (target: Parameters<typeof waitForElementToBeRemoved>[0]): Promise<void> => {
    await render(<GtkLabel>Test</GtkLabel>);

    return waitForElementToBeRemoved(target);
};

const renderLabelWithFakeTimers = async (options?: FakeTimerOptions): Promise<() => Gtk.Widget> => {
    vi.useFakeTimers(options);
    const { container } = await render(<GtkLabel>Present</GtkLabel>);

    return () => within(container).getByText("Present");
};

afterEach(() => {
    vi.useRealTimers();
});

describe("act", () => {
    it("runs a sync callback eagerly, drains microtasks and resolves with its result", async () => {
        const order: number[] = [];
        let isRan = false;

        const settled = act(() => {
            isRan = true;

            queueMicrotask(() => {
                order.push(2);
            });

            order.push(1);
        });

        expect(isRan).toBe(true);
        await settled;
        order.push(3);
        expect(order).toEqual([1, 2, 3]);
        expect(await act(() => 42)).toBe(42);
    });

    it("awaits an async callback before resolving and propagates its value", async () => {
        const order: number[] = [];

        const value = await act(async () => {
            order.push(1);
            await Promise.resolve();
            order.push(2);

            return "ready";
        });

        order.push(3);
        expect(order).toEqual([1, 2, 3]);
        expect(value).toBe("ready");
    });

    it("throws when the callback throws, synchronously or asynchronously", async () => {
        expect(() =>
            act(() => {
                throw new Error("boom");
            }),
        ).toThrow();

        await expect(
            act(async () => {
                await Promise.resolve();
                throw new Error("boom");
            }),
        ).rejects.toThrow();
    });

    it.each([
        ["synchronously", failingCallback],
        ["asynchronously", async () => Promise.resolve().then(failingCallback)],
    ])("keeps rendering updates made outside act after a callback throws %s", async (_mode, callback) => {
        await render(<DebouncedLabel />);
        await expect(Promise.try(() => act(callback))).rejects.toThrow();
        await expect(screen.findByText("Settled")).resolves.toBeDefined();
    });
});

describe("waitFor", () => {
    it("awaits asynchronous success and retries asynchronous failures", async () => {
        let attempts = 0;

        const result = await waitFor(
            async () => {
                await delay(5);
                attempts += 1;

                if (attempts < 2) {
                    throw new Error("Pending");
                }

                return "ready";
            },
            { interval: 5 },
        );

        expect(result).toBe("ready");
        expect(attempts).toBe(2);
    });

    it("rejects when an asynchronous callback settles after its deadline", async () => {
        const pending = delay(150, "late");
        await expect(waitFor(() => pending, { timeout: 20 })).rejects.toThrow();
        await pending;
    });

    it("times out a pending callback before that callback is released", async () => {
        const callback = Promise.withResolvers<string>();

        const release = schedule(() => {
            callback.resolve("late");
        }, 150);

        try {
            await expect(waitFor(() => callback.promise, { timeout: 20 })).rejects.toThrow();
        } finally {
            cancel(release);
            callback.resolve("late");
        }
    });

    it("retries until the callback passes and resolves with its result", async () => {
        let value = 0;
        let attempts = 0;

        setTimeout(() => {
            value = 42;
        }, 50);

        const result = await waitFor(() => {
            attempts++;

            if (value !== 42) {
                throw new Error("Not ready");
            }

            return value;
        });

        expect(result).toBe(42);
        expect(attempts).toBeGreaterThan(1);
    });

    it("lets idle callbacks run while a focused entry blinks its caret", async () => {
        await render(<GtkEntry accessibleLabel="Name" />);
        const entry = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });
        entry.grabFocus();
        let isIdleRun = false;

        GLib.idleAdd(GLib.PRIORITY_DEFAULT_IDLE, () => {
            isIdleRun = true;

            return false;
        });

        await waitFor(() => {
            expect(isIdleRun).toBe(true);
        });
    });

    it("lets idle and low-priority callbacks run while a widget ticks on every frame", async () => {
        await render(<GtkLabel label="Ticking" />);
        const label = await screen.findByText("Ticking");
        const ran: number[] = [];
        const tick = label.addTickCallback(() => GLib.SOURCE_CONTINUE);

        for (const priority of [GLib.PRIORITY_DEFAULT_IDLE, GLib.PRIORITY_LOW]) {
            GLib.idleAdd(priority, () => {
                ran.push(priority);

                return GLib.SOURCE_REMOVE;
            });
        }

        try {
            await waitFor(() => {
                expect(ran).toEqual([GLib.PRIORITY_DEFAULT_IDLE, GLib.PRIORITY_LOW]);
            });
        } finally {
            label.removeTickCallback(tick);
        }
    });

    it("rejects when custom polling attempts never succeed", async () => {
        await expect(waitFor(failingCallback, { timeout: 300, interval: 50 })).rejects.toThrow();
    });

    it("rejects with the last failing assertion, keeping its expected and actual values", async () => {
        const expected = { title: "Renamed" };
        const failing = waitFor(() => expect({ title: "Note" }).toEqual(expected), { timeout: 100 });
        await expect(failing).rejects.toHaveProperty("expected", expected);
        await expect(failing).rejects.toHaveProperty("actual", { title: "Note" });
    });

    it("resolves with a call that succeeds after the timeout elapses", async () => {
        const blockFor = (ms: number): void => {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
        };

        await expect(waitFor(() => "ready", { timeout: 0 })).resolves.toBe("ready");

        await expect(
            waitFor(
                () => {
                    blockFor(150);

                    return "ready";
                },
                { timeout: 50 },
            ),
        ).resolves.toBe("ready");
    });

    it("makes a final call when the timeout elapses between polls", async () => {
        let isReady = false;

        setTimeout(() => {
            isReady = true;
        }, 20);

        const result = waitFor(
            () => {
                if (!isReady) {
                    throw new Error("Not ready");
                }

                return "ready";
            },
            { timeout: 100, interval: 1000 },
        );

        await expect(result).resolves.toBe("ready");
    });

    it("routes a custom onTimeout through waitFor and through a find query", async () => {
        let timeoutCalls = 0;

        const onTimeout = (): Error => {
            timeoutCalls += 1;

            return new Error("custom");
        };

        await expect(waitFor(failingCallback, { timeout: 100, onTimeout })).rejects.toThrow();
        expect(timeoutCalls).toBe(1);
        const { container } = await render(<GtkLabel>Present</GtkLabel>);
        await expect(findByText(container, "Missing", { timeout: 100, onTimeout })).rejects.toThrow();
        expect(timeoutCalls).toBe(2);
    });

    it("takes Testing Library's wait options as a find query's third argument", async () => {
        let timeoutCalls = 0;
        const custom = new Error("custom");

        const onTimeout = (): Error => {
            timeoutCalls += 1;

            return custom;
        };

        await render(<DebouncedLabel />);
        await expect(screen.findByText("Settled", undefined, { timeout: TEST_TIMEOUT })).resolves.toBeDefined();

        await expect(
            screen.findAllByRole(Gtk.AccessibleRole.LABEL, { name: "Settled" }, { interval: 10 }),
        ).resolves.toHaveLength(1);

        await expect(screen.findByText("Missing", { onTimeout }, { timeout: 100 })).rejects.toBe(custom);

        await expect(
            screen.findAllByText("Missing", { timeout: TEST_TIMEOUT }, { timeout: 100, onTimeout }),
        ).rejects.toBe(custom);

        expect(timeoutCalls).toBe(2);
    });
});

describe("waitForElementToBeRemoved", () => {
    it("resolves once the widget, the widgets of an array or a callback target leave the tree", async () => {
        const removalButton = await renderRemovable(
            <GtkListBox>
                <AdwActionRow title="First" />
                <AdwActionRow title="Second" name="removable" />
            </GtkListBox>,
        );

        const first = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "First", as: Adw.ActionRow });
        const second = await screen.findByName("removable", { as: Adw.ActionRow });
        const arrayRemoval = waitForElementToBeRemoved([first, second]);
        const callbackRemoval = waitForElementToBeRemoved(() => (second.getParent() === null ? null : second));
        await userEvent.click(removalButton);
        await expect(arrayRemoval).resolves.toBeUndefined();
        await expect(callbackRemoval).resolves.toBeUndefined();
    });

    it("throws for a target that is absent, empty or never removed", async () => {
        await expect(waitForRemovalOfAbsentTarget([])).rejects.toThrow();
        await expect(waitForRemovalOfAbsentTarget(() => null)).rejects.toThrow();
        await render(<GtkButton label="Permanent" />);
        const widget = await screen.findByText("Permanent");
        await expect(waitForElementToBeRemoved(widget, { timeout: 100 })).rejects.toThrow();
    });

    it.each([
        ["a window", renderWindow],
        ["a dialog in a window of its own", renderDialog],
    ])("resolves once %s has closed", async (_name, renderEditor) => {
        const editor = await renderEditor();
        await userEvent.click(getSave());
        await expect(waitForElementToBeRemoved(editor)).resolves.toBeUndefined();
        expect(editor).not.toBeRooted();
    });

    it("keeps waiting for a window that is only hidden", async () => {
        const Hideable = (): ReactNode => {
            const [isVisible, setIsVisible] = useState(true);

            return (
                <GtkWindow title="Editor" visible={isVisible}>
                    <GtkButton
                        label="Hide"
                        onClicked={() => {
                            setIsVisible(false);
                        }}
                    />
                </GtkWindow>
            );
        };

        await render(<Hideable />);
        const editor = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Editor" });
        const removal = waitForElementToBeRemoved(editor, { timeout: 200 });
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Hide" }));
        await expect(removal).rejects.toThrow();
        expect(editor).not.toBeVisible();
    });

    it.each([
        ["getBy", getSave],
        ["getAllBy", () => screen.getAllByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })],
    ])("resolves once the %s query of its callback finds nothing", async (_name, query) => {
        await render(<SaveAndClose>{(save) => <GtkBox>{save}</GtkBox>}</SaveAndClose>);
        await userEvent.click(getSave());
        await expect(waitForElementToBeRemoved(query)).resolves.toBeUndefined();
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })).toBeNull();
    });

    it("rejects when the query of its callback finds nothing from the start", async () => {
        await render(<GtkLabel>Test</GtkLabel>);
        await expect(waitForElementToBeRemoved(getSave)).rejects.toThrow();
    });

    it("takes no other error of its callback for a removal", async () => {
        await render(<SaveAndClose>{(save) => <GtkBox>{save}</GtkBox>}</SaveAndClose>);
        const failure = new Error("broken");
        const targets = [getSave()];

        const removal = waitForElementToBeRemoved(
            () => {
                const target = targets.pop();

                if (target === undefined) {
                    throw failure;
                }

                return target;
            },
            { timeout: 100 },
        );

        await expect(removal).rejects.toBe(failure);
    });

    describe.each([
        ["a window", renderWindow],
        ["a dialog in a window of its own", renderDialog],
    ])("for %s that has already closed", (_name, renderEditor) => {
        const closeEditor = async (): Promise<Gtk.Accessible> => {
            const editor = await renderEditor();
            await userEvent.click(getSave());

            await waitFor(() => {
                expect(editor).not.toBeRooted();
            });

            return editor;
        };

        it.skipIf(future.v3ClosedWindowErrors)("resolves", async () => {
            await expect(waitForElementToBeRemoved(await closeEditor())).resolves.toBeUndefined();
        });

        it.runIf(future.v3ClosedWindowErrors)("rejects under future.v3ClosedWindowErrors", async () => {
            await expect(waitForElementToBeRemoved(await closeEditor())).rejects.toThrow();
        });
    });
});

describe("fake timers", () => {
    it(
        "lets waitFor settle whether the whole clock, only setTimeout or only Date is faked",
        async () => {
            const faked = await renderLabelWithFakeTimers();
            await expect(waitFor(faked)).resolves.toHaveTextContent("Present");
            vi.useRealTimers();
            const partial = await renderLabelWithFakeTimers({ toFake: ["setTimeout"] });
            await expect(waitFor(partial)).resolves.toHaveTextContent("Present");
            vi.useRealTimers();
            await renderLabelWithFakeTimers({ toFake: ["Date"] });
            await expect(waitFor(failingCallback, { timeout: 100 })).rejects.toThrow();
        },
        TEST_TIMEOUT,
    );

    it(
        "advances the installed fake clock so a component timeout progresses",
        async () => {
            vi.useFakeTimers();
            await render(<DebouncedLabel />);
            await expect(waitFor(() => screen.getByText("Settled"))).resolves.toHaveTextContent("Settled");
        },
        TEST_TIMEOUT,
    );

    it(
        "keeps find queries and user events working",
        async () => {
            let clickCount = 0;
            vi.useFakeTimers();
            await render(<GtkButton label="Press" onClicked={() => (clickCount += 1)} />);
            await screen.findByText("Press");
            await userEvent.click(screen.getByText("Press"));
            expect(clickCount).toBe(1);
        },
        TEST_TIMEOUT,
    );
});
