/// <reference types="@gtkx/react/env" />
import type { GtkWindowProps } from "@gtkx/jsx/gtk";
import type { ReactNode, RefObject } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkLabel,
    GtkListView,
    GtkMenuButton,
    GtkPopover,
    GtkSignalListItemFactory,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { quit, rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, Suspense, use, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

type CloseAnswer = "ignore" | "hide" | "keep";
type SecondaryProps = Omit<GtkWindowProps, "ref" | "visible" | "onCloseRequest"> & {
    windowRef: RefObject<Gtk.Window | null>;
    answer: CloseAnswer;
    onClose?: () => void;
};
type AnchoredProps = {
    popoverRef: RefObject<Gtk.Popover | null>;
    isVisible?: boolean | undefined;
    isAnswered?: boolean;
    onClosed?: () => void;
    onNotifyVisible?: (visible: boolean) => void;
};
type MenuProps = {
    buttonRef: RefObject<Gtk.MenuButton | null>;
    isActive?: boolean | undefined;
    isAnswered?: boolean;
    onNotifyActive?: (active: boolean) => void;
};

const APP_FLAGS = Gio.ApplicationFlags.NON_UNIQUE;
const uniqueAppId = createAppIdFactory("org.gtkx.controlledvisible");

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const isToplevel = (window: Gtk.Window): boolean => {
    const toplevels = Gtk.Window.getToplevels();

    for (let position = 0; position < toplevels.getNItems(); position += 1) {
        if (toplevels.getItem(position) === window) {
            return true;
        }
    }

    return false;
};

const settle = async (): Promise<void> => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
};

const closeWindow = async (window: Gtk.Window): Promise<void> => {
    await act(() => {
        window.close();
    });
    await settle();
};

const SecondaryWindow = ({ windowRef, answer, onClose, ...props }: SecondaryProps) => {
    const [isVisible, setIsVisible] = useState(true);

    return (
        <GtkWindow
            {...props}
            ref={windowRef}
            title="Statistics"
            visible={isVisible}
            onCloseRequest={() => {
                onClose?.();

                if (answer === "hide") {
                    setIsVisible(false);
                }

                return answer === "keep";
            }}
        />
    );
};

const StatisticsApp = ({
    applicationRef,
    windowRef,
}: {
    applicationRef: RefObject<Gtk.Application | null>;
    windowRef: RefObject<Gtk.ApplicationWindow | null>;
}) => {
    const [applicationId] = useState(uniqueAppId);
    const [isVisible, setIsVisible] = useState(true);

    return (
        <GtkApplication ref={applicationRef} applicationId={applicationId} flags={APP_FLAGS}>
            <GtkApplicationWindow title="Main">
                <GtkButton label="Show statistics" onClicked={() => setIsVisible(true)} />
            </GtkApplicationWindow>
            <GtkApplicationWindow
                ref={windowRef}
                title="Statistics"
                visible={isVisible}
                onCloseRequest={() => {
                    setIsVisible(false);

                    return false;
                }}
            />
        </GtkApplication>
    );
};

const Anchored = ({ popoverRef, isVisible, isAnswered = false, onClosed, onNotifyVisible }: AnchoredProps) => {
    const [isAnsweredClosed, setIsAnsweredClosed] = useState(false);

    return (
        <GtkEntry text="Anchor">
            <GtkPopover
                ref={popoverRef}
                visible={isAnsweredClosed ? false : isVisible}
                onClosed={() => {
                    onClosed?.();

                    if (isAnswered) {
                        setIsAnsweredClosed(true);
                    }
                }}
                onNotifyVisible={(visible) => onNotifyVisible?.(visible)}
            >
                <GtkLabel>Popover</GtkLabel>
            </GtkPopover>
        </GtkEntry>
    );
};

const Menu = ({ buttonRef, isActive, isAnswered = false, onNotifyActive }: MenuProps) => {
    const [isAnsweredClosed, setIsAnsweredClosed] = useState(false);

    return (
        <GtkMenuButton
            ref={buttonRef}
            label="Menu"
            active={isAnsweredClosed ? false : isActive}
            onNotifyActive={(active) => {
                onNotifyActive?.(active);

                if (isAnswered && !active) {
                    setIsAnsweredClosed(true);
                }
            }}
        >
            <GtkPopover>
                <GtkLabel>Menu content</GtkLabel>
            </GtkPopover>
        </GtkMenuButton>
    );
};

const renderSecondary = async (answer: CloseAnswer, props: Partial<SecondaryProps> = {}): Promise<Gtk.Window> => {
    const windowRef = createRef<Gtk.Window>();
    await render(
        <GtkWindow title="Main">
            <SecondaryWindow {...props} windowRef={windowRef} answer={answer} />
        </GtkWindow>,
        { container: rootElement },
    );

    return mounted(windowRef);
};

const openPopover = async (props: Omit<AnchoredProps, "isVisible">): Promise<Gtk.Popover> => {
    const { rerender } = await render(<Anchored {...props} isVisible={false} />);
    await rerender(<Anchored {...props} isVisible />);
    const popover = mounted(props.popoverRef);
    await waitFor(() => {
        expect(popover.getVisible()).toBe(true);
    });

    return popover;
};

const menuPopover = (button: Gtk.MenuButton): Gtk.Popover => {
    const popover = button.getPopover();

    if (popover === null) {
        throw new Error("Expected the menu button's popover");
    }

    return popover;
};

const openMenu = async (props: Omit<MenuProps, "isActive">): Promise<Gtk.MenuButton> => {
    const { rerender } = await render(<Menu {...props} isActive={false} />);
    await rerender(<Menu {...props} isActive />);
    const button = mounted(props.buttonRef);
    await waitFor(() => {
        expect(menuPopover(button).getVisible()).toBe(true);
    });

    return button;
};

const pressEscape = async (popover: Gtk.Popover): Promise<void> => {
    await userEvent.keyboard(popover, "{Escape}");
    await settle();
};

const holding =
    <T,>(held: { current: T | null }) =>
    (object: T | null) => {
        if (object !== null) {
            held.current = object;
        }
    };

describe.runIf(future.v3ControlledRestore)("visible with future.v3ControlledRestore", () => {
    describe("a window rendered with visible", () => {
        it("stays open as a toplevel when the app ignores the close", async () => {
            const window = await renderSecondary("ignore");
            await closeWindow(window);

            expect(window.getVisible()).toBe(true);
            expect(isToplevel(window)).toBe(true);
        });

        it("reports the close to onCloseRequest and to handlers connected later", async () => {
            const onClose = vi.fn();
            const window = await renderSecondary("ignore", { onClose });
            const connected = vi.fn(() => false);
            window.connect("close-request", connected);
            await closeWindow(window);

            expect(onClose).toHaveBeenCalledOnce();
            expect(connected).toHaveBeenCalledOnce();
            expect(window.getVisible()).toBe(true);
        });

        it("hides, without destroying, when onCloseRequest renders visible={false}", async () => {
            const window = await renderSecondary("hide");
            await closeWindow(window);

            expect(window.getVisible()).toBe(false);
            expect(isToplevel(window)).toBe(true);
        });

        it("stays open when the app's handler returns true", async () => {
            const window = await renderSecondary("keep");
            await closeWindow(window);

            expect(window.getVisible()).toBe(true);
            expect(isToplevel(window)).toBe(true);
        });

        it("shows a hidden window again as a toplevel of its application", async () => {
            const applicationRef = createRef<Gtk.Application>();
            const windowRef = createRef<Gtk.ApplicationWindow>();
            await render(<StatisticsApp applicationRef={applicationRef} windowRef={windowRef} />, {
                container: rootElement,
            });
            const application = mounted(applicationRef);
            const window = mounted(windowRef);
            await closeWindow(window);
            expect(window.getVisible()).toBe(false);

            await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Show statistics" }));

            expect(window.getVisible()).toBe(true);
            expect(isToplevel(window)).toBe(true);
            expect(window.getApplication()).toBe(application);
            expect(application.getWindows()).toContain(window);
        });

        it("stays open with hideOnClose when the app ignores the close", async () => {
            const window = await renderSecondary("ignore", { hideOnClose: true });
            await closeWindow(window);

            expect(window.getVisible()).toBe(true);
        });

        it("hides with hideOnClose when onCloseRequest renders visible={false}", async () => {
            const window = await renderSecondary("hide", { hideOnClose: true });
            await closeWindow(window);

            expect(window.getVisible()).toBe(false);
            expect(isToplevel(window)).toBe(true);
        });

        it("hides with hideOnClose when onNotifyVisible renders visible={false}", async () => {
            const windowRef = createRef<Gtk.Window>();
            const Closable = () => {
                const [isVisible, setIsVisible] = useState(true);

                return (
                    <GtkWindow
                        ref={windowRef}
                        title="Statistics"
                        hideOnClose
                        visible={isVisible}
                        onNotifyVisible={(visible) => {
                            setIsVisible(visible);
                        }}
                    />
                );
            };
            await render(
                <GtkWindow title="Main">
                    <Closable />
                </GtkWindow>,
                { container: rootElement },
            );
            const window = mounted(windowRef);
            await closeWindow(window);

            expect(window.getVisible()).toBe(false);
        });

        it("keeps a modal window open and modal when the app ignores the close", async () => {
            const window = await renderSecondary("ignore", { modal: true });
            await closeWindow(window);

            expect(window.getVisible()).toBe(true);
            expect(window.getModal()).toBe(true);
            expect(window.getTransientFor()).not.toBeNull();
        });

        it("ends the application when quit answers the close", async () => {
            const windowRef = createRef<Gtk.ApplicationWindow>();
            await render(
                <GtkApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <GtkApplicationWindow ref={windowRef} visible onCloseRequest={quit} />
                </GtkApplication>,
                { container: rootElement },
            );

            await act(() => mounted(windowRef).close());

            await vi.waitFor(() => {
                expect(Gio.Application.getDefault()).toBeNull();
            });
        });
    });

    it("hides a window rendered with visible again when the app shows it inside a hidden Activity", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    <GtkWindow ref={holding(held)} title="Statistics" visible />
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible"), { container: rootElement });
        const window = mounted(held);
        await rerender(tree("hidden"));
        await act(() => {
            window.present();
        });
        await settle();

        expect(window.getVisible()).toBe(false);
    });

    it("hides a popover rendered with visible again when the app opens it inside a hidden Activity", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkEntry text="Anchor">
                <Activity mode={mode}>
                    <GtkPopover ref={holding(held)} visible>
                        <GtkLabel>Popover</GtkLabel>
                    </GtkPopover>
                </Activity>
            </GtkEntry>
        );
        const { rerender } = await render(tree("visible"));
        const popover = mounted(held);
        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
        await rerender(tree("hidden"));
        await act(() => {
            popover.popup();
        });
        await settle();

        expect(popover.getVisible()).toBe(false);
    });

    it("keeps a popover rendered with visible hidden inside a hidden Activity", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkEntry text="Anchor">
                <Activity mode={mode}>
                    <GtkPopover ref={holding(held)} visible>
                        <GtkLabel>Popover</GtkLabel>
                    </GtkPopover>
                </Activity>
            </GtkEntry>
        );
        const { rerender } = await render(tree("visible"));
        await waitFor(() => {
            expect(mounted(held).getVisible()).toBe(true);
        });
        await rerender(tree("hidden"));
        await settle();

        expect(mounted(held).getVisible()).toBe(false);
    });

    it("keeps a window shown when visible is removed, then lets the user close it", async () => {
        const windowRef = createRef<Gtk.Window>();
        const tree = (isVisible: boolean | undefined) => (
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics" visible={isVisible} />
            </GtkWindow>
        );
        const { rerender } = await render(tree(true), { container: rootElement });
        const window = mounted(windowRef);
        await rerender(tree(undefined));
        await settle();

        expect(window.getVisible()).toBe(true);

        await closeWindow(window);

        expect(isToplevel(window)).toBe(false);
    });

    it("keeps a popover open when visible is removed", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const { rerender } = await render(<Anchored popoverRef={popoverRef} isVisible />);
        const popover = mounted(popoverRef);
        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
        await rerender(<Anchored popoverRef={popoverRef} />);
        await settle();

        expect(popover.getVisible()).toBe(true);
    });

    it("keeps a menu open when active is removed", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const { rerender } = await render(<Menu buttonRef={buttonRef} isActive={false} />);
        await rerender(<Menu buttonRef={buttonRef} isActive />);
        const button = mounted(buttonRef);
        await waitFor(() => {
            expect(menuPopover(button).getVisible()).toBe(true);
        });
        await rerender(<Menu buttonRef={buttonRef} />);
        await settle();

        expect(button.getActive()).toBe(true);
        expect(menuPopover(button).getVisible()).toBe(true);
    });

    it("closes a menu the user opens before the next frame when the app renders active={false}", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        await render(<Menu buttonRef={buttonRef} isActive={false} />);
        const button = mounted(buttonRef);
        const shownAtPaint: boolean[] = [];
        const clock = button.getFrameClock();

        if (clock === null) {
            throw new Error("Expected the menu button to be realized");
        }

        const popover = menuPopover(button);
        const handlerId = clock.connect("after-paint", () => {
            shownAtPaint.push(popover.getVisible());
        });
        await act(() => {
            button.popup();
        });
        await waitFor(() => {
            expect(shownAtPaint.length).toBeGreaterThan(0);
        });
        clock.disconnect(handlerId);

        expect(shownAtPaint[0]).toBe(false);
        expect(button.getActive()).toBe(false);
    });

    it("opens a menu rendered with active once its window is shown again", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const tree = (isShown: boolean, isActive: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible={isShown}>
                    <Menu buttonRef={buttonRef} isActive={isActive} />
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree(true, false), { container: rootElement });
        const popover = menuPopover(mounted(buttonRef));
        await rerender(tree(false, false));
        await settle();
        await rerender(tree(true, true));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(popover.getSurface()?.getMapped()).toBe(true);
    });

    it("opens a menu rendered with active inside a popover once the popover opens", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const tree = (isOpen: boolean) => (
            <GtkEntry text="Anchor">
                <GtkPopover visible={isOpen}>
                    <Menu buttonRef={buttonRef} isActive={isOpen} />
                </GtkPopover>
            </GtkEntry>
        );
        const { rerender } = await render(tree(false));
        await rerender(tree(true));
        const button = mounted(buttonRef);

        await waitFor(() => {
            expect(button.getActive()).toBe(true);
        });
        expect(menuPopover(button).getVisible()).toBe(true);
    });

    describe("a window rendered without visible", () => {
        it("is destroyed when the user closes it", async () => {
            const windowRef = createRef<Gtk.Window>();
            await render(
                <GtkWindow title="Main">
                    <GtkWindow ref={windowRef} title="Statistics" />
                </GtkWindow>,
                { container: rootElement },
            );
            const window = mounted(windowRef);
            await closeWindow(window);

            expect(window.getVisible()).toBe(false);
            expect(isToplevel(window)).toBe(false);
        });

        it("ends the application when it is the last window", async () => {
            const applicationRef = createRef<Gtk.Application>();
            const windowRef = createRef<Gtk.ApplicationWindow>();
            await render(
                <GtkApplication ref={applicationRef} applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <GtkApplicationWindow ref={windowRef} />
                </GtkApplication>,
                { container: rootElement },
            );
            const application = mounted(applicationRef);

            await act(() => mounted(windowRef).close());

            expect(application.getWindows()).toHaveLength(0);
            await vi.waitFor(() => {
                expect(Gio.Application.getDefault()).toBeNull();
            });
        });
    });

    describe("a popover rendered with visible", () => {
        it("opens again after Escape when the app ignores the dismissal", async () => {
            const popoverRef = createRef<Gtk.Popover>();
            const onClosed = vi.fn();
            const onNotifyVisible = vi.fn();
            const popover = await openPopover({ popoverRef, onClosed, onNotifyVisible });
            await pressEscape(popover);

            expect(onClosed).toHaveBeenCalledOnce();
            expect(onNotifyVisible).toHaveBeenCalledWith(false);
            expect(popover.getVisible()).toBe(true);
        });

        it("stays closed after Escape when onClosed renders visible={false}", async () => {
            const popoverRef = createRef<Gtk.Popover>();
            const popover = await openPopover({ popoverRef, isAnswered: true });
            const shown = vi.fn();
            popover.connect("show", shown);
            await pressEscape(popover);

            expect(popover.getVisible()).toBe(false);
            expect(shown).not.toHaveBeenCalled();
        });

        it("closes when the app renders visible={false}", async () => {
            const popoverRef = createRef<Gtk.Popover>();
            const { rerender } = await render(<Anchored popoverRef={popoverRef} isVisible />);
            const popover = mounted(popoverRef);
            await waitFor(() => {
                expect(popover.getVisible()).toBe(true);
            });
            await rerender(<Anchored popoverRef={popoverRef} isVisible={false} />);
            await settle();

            expect(popover.getVisible()).toBe(false);
        });
    });

    describe("a popover rendered without visible", () => {
        it("stays closed after Escape", async () => {
            const popoverRef = createRef<Gtk.Popover>();
            await render(<Anchored popoverRef={popoverRef} />);
            const popover = mounted(popoverRef);
            await act(() => {
                popover.popup();
            });
            await pressEscape(popover);

            expect(popover.getVisible()).toBe(false);
        });
    });

    describe("a menu button rendered with active", () => {
        it("opens its popover again after Escape when the app ignores the dismissal", async () => {
            const buttonRef = createRef<Gtk.MenuButton>();
            const onNotifyActive = vi.fn();
            const button = await openMenu({ buttonRef, onNotifyActive });
            await pressEscape(menuPopover(button));

            expect(onNotifyActive).toHaveBeenCalledWith(false);
            expect(button.getActive()).toBe(true);
            expect(menuPopover(button).getVisible()).toBe(true);
        });

        it("stays closed after Escape when onNotifyActive renders active={false}", async () => {
            const buttonRef = createRef<Gtk.MenuButton>();
            const button = await openMenu({ buttonRef, isAnswered: true });
            const shown = vi.fn();
            menuPopover(button).connect("show", shown);
            await pressEscape(menuPopover(button));

            expect(button.getActive()).toBe(false);
            expect(shown).not.toHaveBeenCalled();
        });
    });

    it("keeps a menu rendered with active closed while an Activity hides its button", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const opened = (
            <GtkBox>
                <Menu buttonRef={buttonRef} isActive />
            </GtkBox>
        );
        const { rerender } = await render(
            <Activity mode="visible">
                <GtkBox>
                    <Menu buttonRef={buttonRef} isActive={false} />
                </GtkBox>
            </Activity>,
        );
        await rerender(<Activity mode="visible">{opened}</Activity>);
        const button = mounted(buttonRef);
        await rerender(<Activity mode="hidden">{opened}</Activity>);
        await settle();

        expect(menuPopover(button).getVisible()).toBe(false);

        await rerender(<Activity mode="visible">{opened}</Activity>);

        await waitFor(() => {
            expect(menuPopover(button).getVisible()).toBe(true);
        });
        expect(button.getActive()).toBe(true);
    });

    it("keeps a menu rendered with active closed while its window is hidden", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const windowRef = createRef<Gtk.Window>();
        const tree = (isVisible: boolean, isActive: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics" visible={isVisible}>
                    <Menu buttonRef={buttonRef} isActive={isActive} />
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree(true, false), { container: rootElement });
        await rerender(tree(true, true));
        const button = mounted(buttonRef);
        await rerender(tree(false, true));
        await settle();

        expect(mounted(windowRef).getVisible()).toBe(false);
        expect(menuPopover(button).getVisible()).toBe(false);
    });

    describe("a menu button rendered without active", () => {
        it("stays closed after Escape", async () => {
            const buttonRef = createRef<Gtk.MenuButton>();
            await render(<Menu buttonRef={buttonRef} />);
            const button = mounted(buttonRef);
            await act(() => {
                button.popup();
            });
            await pressEscape(menuPopover(button));

            expect(button.getActive()).toBe(false);
        });
    });
});

describe.skipIf(future.v3ControlledRestore)("visible without future.v3ControlledRestore", () => {
    it("destroys a window rendered with visible when the user closes it", async () => {
        const window = await renderSecondary("ignore");
        await closeWindow(window);

        expect(window.getVisible()).toBe(false);
        expect(isToplevel(window)).toBe(false);
    });

    it("leaves a popover rendered with visible closed after Escape", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const popover = await openPopover({ popoverRef });
        await pressEscape(popover);

        expect(popover.getVisible()).toBe(false);
    });

    it("closes a popover when visible is removed", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const { rerender } = await render(<Anchored popoverRef={popoverRef} isVisible />);
        const popover = mounted(popoverRef);
        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
        await rerender(<Anchored popoverRef={popoverRef} />);
        await settle();

        expect(popover.getVisible()).toBe(false);
    });

    it("leaves a menu button rendered with active closed after Escape", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const button = await openMenu({ buttonRef });
        await pressEscape(menuPopover(button));

        expect(button.getActive()).toBe(false);
    });
});

describe("a window rendered with visible inside an Activity", () => {
    it("is hidden while the Activity is hidden and shown again once it is revealed", async () => {
        const applicationRef = createRef<Gtk.Application>();
        const held: { current: Gtk.Window | null } = { current: null };
        const applicationId = uniqueAppId();
        const tree = (mode: "visible" | "hidden") => (
            <GtkApplication ref={applicationRef} applicationId={applicationId} flags={APP_FLAGS}>
                <GtkApplicationWindow title="Main" />
                <Activity mode={mode}>
                    <GtkApplicationWindow ref={holding(held)} title="Statistics" visible />
                </Activity>
            </GtkApplication>
        );
        const { rerender } = await render(tree("visible"), { container: rootElement });
        const application = mounted(applicationRef);
        const window = mounted(held);
        await rerender(tree("hidden"));
        await settle();

        expect(window.getVisible()).toBe(false);
        expect(isToplevel(window)).toBe(true);
        expect(window.getApplication()).toBe(application);

        await rerender(tree("visible"));
        await settle();

        expect(mounted(held)).toBe(window);
        expect(window.getVisible()).toBe(true);
        expect(isToplevel(window)).toBe(true);
    });

    it("stays hidden once the Activity is revealed while the app renders visible={false}", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden", isVisible: boolean) => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    <GtkWindow ref={holding(held)} title="Statistics" visible={isVisible} />
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible", true), { container: rootElement });
        const window = mounted(held);
        await rerender(tree("visible", false));
        await rerender(tree("hidden", false));
        await rerender(tree("visible", false));
        await settle();

        expect(window.getVisible()).toBe(false);
        expect(isToplevel(window)).toBe(true);
    });

    it("is not shown while the Activity is hidden, even when visible={true} is rendered meanwhile", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden", isVisible: boolean) => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    <GtkWindow
                        ref={holding(held)}
                        title={isVisible ? "Statistics" : "Hidden statistics"}
                        visible={isVisible}
                    />
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible", false), { container: rootElement });
        const window = mounted(held);
        await rerender(tree("hidden", false));
        const shown = vi.fn();
        window.connect("show", shown);
        await rerender(tree("hidden", true));
        await waitFor(() => {
            expect(window.getTitle()).toBe("Statistics");
        });

        expect(shown).not.toHaveBeenCalled();
        expect(window.getVisible()).toBe(false);

        await rerender(tree("visible", true));
        await settle();

        expect(window.getVisible()).toBe(true);
    });

    it("is destroyed when it is removed while the Activity is hidden", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden", isRendered: boolean) => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    {isRendered && <GtkWindow ref={holding(held)} title="Statistics" visible />}
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible", true), { container: rootElement });
        const window = mounted(held);
        await rerender(tree("hidden", true));
        await settle();
        await rerender(tree("hidden", false));
        await settle();

        expect(isToplevel(window)).toBe(false);
    });
});

describe("a popover rendered with visible inside an Activity", () => {
    it("does not open while the Activity is hidden and opens once it is revealed", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const tree = (mode: "visible" | "hidden", isVisible: boolean) => (
            <GtkEntry text="Anchor">
                <Activity mode={mode}>
                    <GtkPopover ref={holding(held)} visible={isVisible}>
                        <GtkLabel>Popover</GtkLabel>
                    </GtkPopover>
                </Activity>
            </GtkEntry>
        );
        const { rerender } = await render(tree("visible", false));
        const popover = mounted(held);
        await rerender(tree("hidden", false));
        await rerender(tree("hidden", true));
        await settle();

        expect(popover.getVisible()).toBe(false);

        await rerender(tree("visible", true));

        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
    });

    it("stays closed after the Activity is revealed when it renders no visible", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkEntry text="Anchor">
                <Activity mode={mode}>
                    <GtkPopover ref={holding(held)}>
                        <GtkLabel>Popover</GtkLabel>
                    </GtkPopover>
                </Activity>
            </GtkEntry>
        );
        const { rerender } = await render(tree("visible"));
        const popover = mounted(held);
        await rerender(tree("hidden"));
        await rerender(tree("visible"));
        await settle();

        expect(popover.getVisible()).toBe(false);
    });

    it("does not report the Activity hiding it as a dismissal", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const onClosed = vi.fn();
        const onNotifyVisible = vi.fn();
        const Dismissable = ({ mode }: { mode: "visible" | "hidden" }) => {
            const [isOpen, setIsOpen] = useState(true);

            return (
                <GtkEntry text="Anchor">
                    <Activity mode={mode}>
                        <GtkPopover
                            ref={holding(held)}
                            visible={isOpen}
                            onClosed={() => {
                                onClosed();
                                setIsOpen(false);
                            }}
                            onNotifyVisible={(visible) => {
                                onNotifyVisible(visible);
                            }}
                        >
                            <GtkLabel>Popover</GtkLabel>
                        </GtkPopover>
                    </Activity>
                </GtkEntry>
            );
        };
        const { rerender } = await render(<Dismissable mode="visible" />);
        const popover = mounted(held);
        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
        onNotifyVisible.mockClear();
        await rerender(<Dismissable mode="hidden" />);
        await settle();

        expect(popover.getVisible()).toBe(false);
        expect(onClosed).not.toHaveBeenCalled();
        expect(onNotifyVisible).not.toHaveBeenCalled();

        await rerender(<Dismissable mode="visible" />);

        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
    });

    it("opens on reveal only once the window revealed with it is on screen", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const windowRef = createRef<Gtk.Window>();
        const windowMappedAtShow: (boolean | undefined)[] = [];
        const tree = (isShown: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics" visible={isShown}>
                    <GtkEntry text="Anchor">
                        <Activity mode={isShown ? "visible" : "hidden"}>
                            <GtkPopover ref={holding(held)} visible>
                                <GtkLabel>Popover</GtkLabel>
                            </GtkPopover>
                        </Activity>
                    </GtkEntry>
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree(true), { container: rootElement });
        const popover = mounted(held);
        await waitFor(() => {
            expect(popover.getVisible()).toBe(true);
        });
        await rerender(tree(false));
        await settle();
        popover.connect("show", () => {
            windowMappedAtShow.push(mounted(windowRef).getSurface()?.getMapped());
        });
        await rerender(tree(true));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(windowMappedAtShow).toEqual([true]);
    });
});

describe("an open popover below an element a boundary hides", () => {
    it("opens again once its own content has loaded", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const onClosed = vi.fn();
        const { promise, resolve } = Promise.withResolvers<string>();
        const Content = ({ isLoading }: { isLoading: boolean }) => (
            <GtkLabel>{isLoading ? use(promise) : "Popover"}</GtkLabel>
        );
        const tree = (isLoading: boolean) => (
            <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                <GtkEntry text="Anchor">
                    <GtkPopover ref={popoverRef} visible onClosed={onClosed}>
                        <Content isLoading={isLoading} />
                    </GtkPopover>
                </GtkEntry>
            </Suspense>
        );
        const { rerender } = await render(tree(false));
        const popover = mounted(popoverRef);
        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        await rerender(tree(true));
        await settle();
        expect(popover.getVisible()).toBe(false);
        await act(() => {
            resolve("Loaded");
        });

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(onClosed).not.toHaveBeenCalled();
    });

    it("stays closed until both boundaries around it are revealed", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const onClosed = vi.fn();
        const tree = (outer: "visible" | "hidden", inner: "visible" | "hidden") => (
            <GtkBox>
                <Activity mode={outer}>
                    <GtkBox>
                        <Activity mode={inner}>
                            <GtkBox>
                                <GtkEntry text="Anchor">
                                    <GtkPopover ref={holding(held)} visible onClosed={onClosed}>
                                        <GtkLabel>Popover</GtkLabel>
                                    </GtkPopover>
                                </GtkEntry>
                            </GtkBox>
                        </Activity>
                    </GtkBox>
                </Activity>
            </GtkBox>
        );
        const { rerender } = await render(tree("visible", "visible"));
        const popover = mounted(held);
        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        await rerender(tree("hidden", "visible"));
        await rerender(tree("hidden", "hidden"));
        await rerender(tree("visible", "hidden"));
        await settle();
        expect(popover.getVisible()).toBe(false);
        await rerender(tree("visible", "visible"));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(onClosed).not.toHaveBeenCalled();
    });
});

describe("a popover GTK has no room for", () => {
    const LARGER_THAN_ANY_DISPLAY = 20_000;
    type HintProps = { size: number; onClosed: () => void; popoverRef?: RefObject<Gtk.Popover | null> };

    const Hint = ({ size, onClosed, popoverRef }: HintProps) => (
        <GtkEntry text="Anchor">
            <GtkPopover ref={popoverRef} visible autohide={false} onClosed={onClosed}>
                <GtkLabel heightRequest={size}>Hint</GtkLabel>
            </GtkPopover>
        </GtkEntry>
    );

    it("closes once", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const onClosed = vi.fn();
        await render(<Hint size={LARGER_THAN_ANY_DISPLAY} onClosed={onClosed} popoverRef={popoverRef} />);
        await waitFor(() => {
            expect(onClosed).toHaveBeenCalled();
        });
        await settle();

        expect(onClosed).toHaveBeenCalledTimes(1);
        expect(mounted(popoverRef).getVisible()).toBe(false);
    });

    it("closes once when a menu button opens it", async () => {
        const onNotifyActive = vi.fn();
        await render(
            <GtkMenuButton
                label="Menu"
                active
                onNotifyActive={(active) => {
                    onNotifyActive(active);
                }}
            >
                <GtkPopover>
                    <GtkLabel heightRequest={LARGER_THAN_ANY_DISPLAY}>Menu content</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );
        await waitFor(() => {
            expect(onNotifyActive).toHaveBeenCalled();
        });
        await settle();

        expect(onNotifyActive.mock.calls).toEqual([[false]]);
    });

    it.runIf(future.v3ControlledRestore)("is tried again once for each render", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        const onClosed = vi.fn();
        const { rerender } = await render(
            <Hint
                size={LARGER_THAN_ANY_DISPLAY}
                onClosed={() => {
                    onClosed();
                }}
                popoverRef={popoverRef}
            />,
        );
        await waitFor(() => {
            expect(onClosed).toHaveBeenCalledTimes(1);
        });
        await rerender(
            <Hint
                size={LARGER_THAN_ANY_DISPLAY}
                onClosed={() => {
                    onClosed();
                }}
                popoverRef={popoverRef}
            />,
        );
        await waitFor(() => {
            expect(onClosed).toHaveBeenCalledTimes(2);
        });
        await settle();
        expect(onClosed).toHaveBeenCalledTimes(2);
        await rerender(
            <Hint
                size={20}
                onClosed={() => {
                    onClosed();
                }}
                popoverRef={popoverRef}
            />,
        );

        await waitFor(() => {
            expect(mounted(popoverRef).getMapped()).toBe(true);
        });
        await settle();
        expect(mounted(popoverRef).getVisible()).toBe(true);
        expect(onClosed).toHaveBeenCalledTimes(2);
    });
});

describe("the first render of a window", () => {
    const shownWindows: [string, Pick<GtkWindowProps, "visible" | "defaultVisible">][] = [
        ["without visible", {}],
        ["with visible", { visible: true }],
        ["with defaultVisible", { defaultVisible: true }],
    ];

    it.each(shownWindows)("sets its refs before its realize and map handlers run %s", async (_name, props) => {
        const windowRef = createRef<Gtk.Window>();
        const buttonRef = createRef<Gtk.Button>();
        const calls: [string, boolean][] = [];
        const record = (name: string) => () => {
            calls.push([name, windowRef.current !== null && buttonRef.current !== null]);
        };
        await render(
            <GtkWindow {...props} ref={windowRef} onRealize={record("window realize")} onMap={record("window map")}>
                <GtkButton ref={buttonRef} onRealize={record("button realize")} onMap={record("button map")} />
            </GtkWindow>,
            { container: rootElement },
        );
        expect(calls).toEqual([
            ["window realize", true],
            ["button realize", true],
            ["button map", true],
            ["window map", true],
        ]);
    });

    it.each(shownWindows)("sets up the rows of a list as it shows them %s", async (_name, props) => {
        const calls: string[] = [];
        await render(
            <GtkWindow {...props} onMap={() => calls.push("window map")}>
                <GtkListView
                    model={new Gtk.NoSelection({ model: Gtk.StringList.new(["one"]) })}
                    factory={<GtkSignalListItemFactory onSetup={() => calls.push("setup")} />}
                />
            </GtkWindow>,
            { container: rootElement },
        );
        expect(calls).toEqual(["setup", "window map"]);
    });

    it.each(shownWindows)("selects the default text of the entry that takes the focus %s", async (_name, props) => {
        const entryRef = createRef<Gtk.Entry>();
        await render(
            <GtkWindow {...props} title="Save as">
                <GtkEntry ref={entryRef} defaultText="Draft" />
            </GtkWindow>,
            { container: rootElement },
        );
        expect(mounted(entryRef).getSelectionBounds()).toEqual([true, 0, "Draft".length]);
    });
});

describe("default visibility", () => {
    it("mounts a window with defaultVisible={false} hidden and leaves it to the user", async () => {
        const windowRef = createRef<Gtk.Window>();
        await render(
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics" defaultVisible={false} />
            </GtkWindow>,
            { container: rootElement },
        );
        const window = mounted(windowRef);
        await settle();

        expect(window.getVisible()).toBe(false);
        expect(isToplevel(window)).toBe(true);

        await act(() => {
            window.present();
        });
        await closeWindow(window);

        expect(isToplevel(window)).toBe(false);
    });

    it("keeps a window with defaultVisible={false} hidden after an Activity hides and reveals it", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    <GtkWindow ref={holding(held)} title="Statistics" defaultVisible={false} />
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible"), { container: rootElement });
        const window = mounted(held);
        await rerender(tree("hidden"));
        await rerender(tree("visible"));
        await settle();

        expect(window.getVisible()).toBe(false);
    });

    it("opens a popover with defaultVisible once the window it mounts with is on screen", async () => {
        const windowRef = createRef<Gtk.Window>();
        const held: { current: Gtk.Popover | null } = { current: null };
        const windowMappedAtShow: (boolean | undefined)[] = [];
        const watch = (popover: Gtk.Popover | null): void => {
            if (popover !== null && held.current === null) {
                held.current = popover;
                popover.connect("show", () => {
                    windowMappedAtShow.push(mounted(windowRef).getSurface()?.getMapped());
                });
            }
        };
        await render(
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics">
                    <GtkEntry text="Anchor">
                        <GtkPopover ref={watch} defaultVisible>
                            <GtkLabel>Popover</GtkLabel>
                        </GtkPopover>
                    </GtkEntry>
                </GtkWindow>
            </GtkWindow>,
            { container: rootElement },
        );

        await waitFor(() => {
            expect(mounted(held).getMapped()).toBe(true);
        });
        expect(windowMappedAtShow).toEqual([true]);
    });

    it("opens a menu with defaultActive once the window it mounts with is on screen", async () => {
        const windowRef = createRef<Gtk.Window>();
        const held: { current: Gtk.MenuButton | null } = { current: null };
        const windowMappedAtShow: (boolean | undefined)[] = [];
        const watch = (button: Gtk.MenuButton | null): void => {
            if (button !== null && held.current === null) {
                held.current = button;
                menuPopover(button).connect("show", () => {
                    windowMappedAtShow.push(mounted(windowRef).getSurface()?.getMapped());
                });
            }
        };
        await render(
            <GtkWindow title="Main">
                <GtkWindow ref={windowRef} title="Statistics">
                    <GtkMenuButton ref={watch} label="Menu" defaultActive>
                        <GtkPopover>
                            <GtkLabel>Menu content</GtkLabel>
                        </GtkPopover>
                    </GtkMenuButton>
                </GtkWindow>
            </GtkWindow>,
            { container: rootElement },
        );

        await waitFor(() => {
            expect(menuPopover(mounted(held)).getMapped()).toBe(true);
        });
        expect(mounted(held).getActive()).toBe(true);
        expect(windowMappedAtShow).toEqual([true]);
    });
});

describe("a menu button rendered with active", () => {
    it.each([
        { from: "Sort", to: "Filter" },
        { from: "Filter", to: "Sort" },
    ])("opens $to in the render that closes $from", async ({ from, to }) => {
        const tree = (open: string) => (
            <GtkBox>
                {["Sort", "Filter"].map((label) => (
                    <GtkMenuButton key={label} label={label} active={open === label} onNotifyActive={() => undefined}>
                        <GtkPopover>
                            <GtkLabel>{`${label} options`}</GtkLabel>
                        </GtkPopover>
                    </GtkMenuButton>
                ))}
            </GtkBox>
        );
        const { rerender } = await render(tree(from));
        await waitFor(() => {
            expect(screen.getByText(`${from} options`)).toBeVisible();
        });
        await rerender(tree(to));

        await waitFor(() => {
            expect(screen.getByText(`${to} options`)).toBeVisible();
        });
        expect(screen.queryByText(`${from} options`)).toBeNull();
    });

    it("opens a menu rendered with active at mount once its window is on screen", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        await render(<Menu buttonRef={buttonRef} isActive />);
        const popover = menuPopover(mounted(buttonRef));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(popover.getSurface()?.getMapped()).toBe(true);
    });

    it("opens a menu rendered with active once its window is first shown", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const tree = (isShown: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible={isShown}>
                    <Menu buttonRef={buttonRef} isActive={isShown} />
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree(false), { container: rootElement });
        await rerender(tree(true));
        const popover = menuPopover(mounted(buttonRef));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
        expect(popover.getSurface()?.getMapped()).toBe(true);
    });

    it("opens the popover of a menu given defaultActive and closes a child popover rendered closed", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const shown = vi.fn();
        const watch = (popover: Gtk.Popover | null): void => {
            if (popover !== null && held.current === null) {
                held.current = popover;
                popover.connect("show", shown);
            }
        };
        await render(
            <GtkMenuButton label="Menu" defaultActive>
                <GtkPopover ref={watch} visible={false}>
                    <GtkLabel>Menu content</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );
        await waitFor(() => {
            expect(shown).toHaveBeenCalled();
        });
        await settle();

        expect(mounted(held).getVisible()).toBe(!future.v3ControlledRestore);
    });
});

describe("a hideOnClose window the user closed before an Activity hides it", () => {
    it("stays hidden after the Activity is revealed", async () => {
        const held: { current: Gtk.Window | null } = { current: null };
        const tree = (mode: "visible" | "hidden") => (
            <GtkWindow title="Main">
                <Activity mode={mode}>
                    <GtkWindow ref={holding(held)} title="Statistics" hideOnClose />
                </Activity>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible"), { container: rootElement });
        const window = mounted(held);
        await closeWindow(window);
        expect(window.getVisible()).toBe(false);
        await rerender(tree("hidden"));
        await rerender(tree("visible"));
        await settle();

        expect(window.getVisible()).toBe(false);
    });
});

describe("an opening that an Activity hides before it happens", () => {
    it("opens a popover given defaultVisible once the Activity is revealed and its window is shown", async () => {
        const held: { current: Gtk.Popover | null } = { current: null };
        const tree = (mode: "visible" | "hidden", isShown: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible={isShown}>
                    <GtkEntry text="Anchor">
                        <Activity mode={mode}>
                            <GtkPopover ref={holding(held)} defaultVisible>
                                <GtkLabel>Popover</GtkLabel>
                            </GtkPopover>
                        </Activity>
                    </GtkEntry>
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible", false), { container: rootElement });
        const popover = mounted(held);
        await rerender(tree("hidden", false));
        await rerender(tree("visible", false));
        await settle();
        expect(popover.getVisible()).toBe(false);
        await rerender(tree("visible", true));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
    });

    it("opens a menu given defaultActive once the Activity is revealed and its window is shown", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const tree = (mode: "visible" | "hidden", isShown: boolean) => (
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible={isShown}>
                    <Activity mode={mode}>
                        <GtkMenuButton ref={buttonRef} label="Menu" defaultActive>
                            <GtkPopover>
                                <GtkLabel>Menu content</GtkLabel>
                            </GtkPopover>
                        </GtkMenuButton>
                    </Activity>
                </GtkWindow>
            </GtkWindow>
        );
        const { rerender } = await render(tree("visible", false), { container: rootElement });
        const button = mounted(buttonRef);
        await rerender(tree("hidden", false));
        await rerender(tree("visible", false));
        await settle();
        expect(button.getActive()).toBe(false);
        await rerender(tree("visible", true));

        await waitFor(() => {
            expect(menuPopover(button).getMapped()).toBe(true);
        });
    });
});

describe("an opening of an element an Activity mounts hidden", () => {
    const getChild = <T extends Gtk.Widget>(parent: Gtk.Widget, type: abstract new (...args: never[]) => T): T => {
        for (let child = parent.getFirstChild(); child !== null; child = child.getNextSibling()) {
            if (child instanceof type) {
                return child;
            }
        }

        throw new Error("Expected the child");
    };

    it("opens a popover given defaultVisible once the Activity is revealed", async () => {
        const entryRef = createRef<Gtk.Entry>();
        const tree = (mode: "visible" | "hidden") => (
            <GtkWindow title="Main">
                <GtkEntry ref={entryRef} text="Anchor">
                    <Activity mode={mode}>
                        <GtkPopover defaultVisible>
                            <GtkLabel>Popover</GtkLabel>
                        </GtkPopover>
                    </Activity>
                </GtkEntry>
            </GtkWindow>
        );
        const { rerender } = await render(tree("hidden"), { container: rootElement });
        await settle();
        const popover = getChild(mounted(entryRef), Gtk.Popover);
        expect(popover.getVisible()).toBe(false);
        await rerender(tree("visible"));

        await waitFor(() => {
            expect(popover.getMapped()).toBe(true);
        });
    });

    it.each([
        { name: "the Activity hides", isNested: false },
        { name: "an element the Activity hides holds", isNested: true },
    ])("opens a menu given defaultActive that $name once the Activity is revealed", async ({ isNested }) => {
        const boxRef = createRef<Gtk.Box>();
        const menu = (
            <GtkMenuButton label="Menu" defaultActive>
                <GtkPopover>
                    <GtkLabel>Menu content</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>
        );
        const tree = (mode: "visible" | "hidden") => (
            <GtkWindow title="Main">
                <GtkBox ref={boxRef}>
                    <Activity mode={mode}>{isNested ? <GtkBox>{menu}</GtkBox> : menu}</Activity>
                </GtkBox>
            </GtkWindow>
        );
        const { rerender } = await render(tree("hidden"), { container: rootElement });
        await settle();
        const holder = getChild(mounted(boxRef), Gtk.Widget);
        const button = holder instanceof Gtk.MenuButton ? holder : getChild(holder, Gtk.MenuButton);
        expect(button.getActive()).toBe(false);
        await rerender(tree("visible"));

        await waitFor(() => {
            expect(menuPopover(button).getMapped()).toBe(true);
        });
    });
});

describe("a popover given defaultVisible and then visible={false}", () => {
    const tree = (
        props: { visible?: boolean },
        windowRef: RefObject<Gtk.Window | null>,
        held: { current: Gtk.Popover | null },
        other: { current: Gtk.Popover | null },
    ) => (
        <GtkWindow title="Main">
            <GtkWindow ref={windowRef} title="Statistics" defaultVisible={false}>
                <GtkBox>
                    <GtkEntry text="Anchor">
                        <GtkPopover ref={holding(held)} autohide={false} defaultVisible {...props}>
                            <GtkLabel>Popover</GtkLabel>
                        </GtkPopover>
                    </GtkEntry>
                    <GtkEntry text="Other anchor">
                        <GtkPopover ref={holding(other)} autohide={false} defaultVisible>
                            <GtkLabel>Other popover</GtkLabel>
                        </GtkPopover>
                    </GtkEntry>
                </GtkBox>
            </GtkWindow>
        </GtkWindow>
    );

    const showWindow = async (windowRef: RefObject<Gtk.Window | null>, other: { current: Gtk.Popover | null }) => {
        await act(() => {
            mounted(windowRef).present();
        });
        await waitFor(() => {
            expect(mounted(other).getMapped()).toBe(true);
        });
        await settle();
    };

    it("does not open once its window is shown", async () => {
        const windowRef = createRef<Gtk.Window>();
        const held: { current: Gtk.Popover | null } = { current: null };
        const other: { current: Gtk.Popover | null } = { current: null };
        const { rerender } = await render(tree({}, windowRef, held, other), { container: rootElement });
        await rerender(tree({ visible: false }, windowRef, held, other));
        await showWindow(windowRef, other);

        expect(mounted(held).getVisible()).toBe(false);
    });

    it("closes once open", async () => {
        const windowRef = createRef<Gtk.Window>();
        const held: { current: Gtk.Popover | null } = { current: null };
        const other: { current: Gtk.Popover | null } = { current: null };
        const { rerender } = await render(tree({}, windowRef, held, other), { container: rootElement });
        await showWindow(windowRef, other);
        expect(mounted(held).getVisible()).toBe(true);
        await rerender(tree({ visible: false }, windowRef, held, other));
        await settle();

        expect(mounted(held).getVisible()).toBe(false);
    });
});

describe("a menu button waiting for its window to open", () => {
    const tree = (
        props: { active?: boolean; defaultActive?: boolean },
        mode: "visible" | "hidden",
        isShown: boolean,
        buttonRef: RefObject<Gtk.MenuButton | null>,
    ) => (
        <GtkWindow title="Main">
            <GtkWindow title="Statistics" visible={isShown}>
                <Activity mode={mode}>
                    <GtkMenuButton ref={buttonRef} label="Menu" {...props}>
                        <GtkPopover>
                            <GtkLabel>Menu content</GtkLabel>
                        </GtkPopover>
                    </GtkMenuButton>
                </Activity>
            </GtkWindow>
        </GtkWindow>
    );

    it("stays closed after active is removed and an Activity hides and reveals it", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const { rerender } = await render(tree({ active: true }, "visible", false, buttonRef), {
            container: rootElement,
        });
        await rerender(tree({}, "visible", false, buttonRef));
        await rerender(tree({}, "hidden", false, buttonRef));
        await rerender(tree({}, "visible", false, buttonRef));
        await rerender(tree({}, "visible", true, buttonRef));
        await settle();
        await settle();

        expect(mounted(buttonRef).getActive()).toBe(false);
    });

    it("opens with an active={true} rendered after its defaultActive", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const { rerender } = await render(tree({ defaultActive: true }, "visible", false, buttonRef), {
            container: rootElement,
        });
        await rerender(tree({ defaultActive: true, active: true }, "visible", false, buttonRef));
        await rerender(tree({ defaultActive: true, active: true }, "visible", true, buttonRef));
        const button = mounted(buttonRef);

        await waitFor(() => {
            expect(menuPopover(button).getMapped()).toBe(true);
        });
    });
});

type Column = "omitted" | "true" | "false" | "default true" | "default false";
type Step = { column: Column; tag: string };
type Sequence = { name: string; whileHidden: (column: Column) => Step[] | null };
type Cell = { mode: "visible" | "hidden"; column: Column; tag: string; isPresent: boolean; onUser: () => void };
type ActivityRow = {
    name: string;
    columns: Column[];
    isInRoot: boolean;
    isControlled: boolean;
    shownAtMount: (column: Column) => boolean;
    shownWhenRemoved: boolean;
    tree: (cell: Cell, held: { current: Gtk.Widget | null }) => ReactNode;
    shown: (widget: Gtk.Widget) => boolean;
};

const FLIPPED: Record<Column, Column> = {
    omitted: "omitted",
    true: "false",
    false: "true",
    "default true": "default false",
    "default false": "default true",
};

const columnProps = (prop: "visible" | "active", column: Column): Record<string, boolean> => {
    const defaultName = prop === "visible" ? "defaultVisible" : "defaultActive";

    return {
        omitted: {},
        true: { [prop]: true },
        false: { [prop]: false },
        "default true": { [defaultName]: true },
        "default false": { [defaultName]: false },
    }[column];
};

const shownWhenGiven =
    (whenOmitted: boolean) =>
    (column: Column): boolean =>
        column === "omitted" ? whenOmitted : column === "true" || column === "default true";

const ACTIVITY_ROWS: ActivityRow[] = [
    {
        name: "a plain widget",
        columns: ["omitted", "true", "false"],
        isInRoot: false,
        isControlled: false,
        shownAtMount: shownWhenGiven(true),
        shownWhenRemoved: true,
        tree: (cell, held) => (
            <GtkBox>
                <Activity mode={cell.mode}>
                    {cell.isPresent && (
                        <GtkLabel
                            ref={holding(held)}
                            label="Label"
                            tooltipText={cell.tag}
                            onNotifyVisible={cell.onUser}
                            {...columnProps("visible", cell.column)}
                        />
                    )}
                </Activity>
            </GtkBox>
        ),
        shown: (widget) => widget.getVisible(),
    },
    {
        name: "a window",
        columns: ["omitted", "true", "false", "default true", "default false"],
        isInRoot: true,
        isControlled: true,
        shownAtMount: shownWhenGiven(true),
        shownWhenRemoved: true,
        tree: (cell, held) => (
            <GtkWindow title="Main">
                <Activity mode={cell.mode}>
                    {cell.isPresent && (
                        <GtkWindow
                            ref={holding(held)}
                            title={`Statistics ${cell.tag}`}
                            onNotifyVisible={cell.onUser}
                            {...columnProps("visible", cell.column)}
                        />
                    )}
                </Activity>
            </GtkWindow>
        ),
        shown: (widget) => widget.getVisible(),
    },
    {
        name: "a popover",
        columns: ["omitted", "true", "false", "default true", "default false"],
        isInRoot: false,
        isControlled: true,
        shownAtMount: shownWhenGiven(false),
        shownWhenRemoved: false,
        tree: (cell, held) => (
            <GtkEntry text="Anchor">
                <Activity mode={cell.mode}>
                    {cell.isPresent && (
                        <GtkPopover
                            ref={holding(held)}
                            tooltipText={cell.tag}
                            onClosed={cell.onUser}
                            onNotifyVisible={cell.onUser}
                            {...columnProps("visible", cell.column)}
                        >
                            <GtkLabel>Popover</GtkLabel>
                        </GtkPopover>
                    )}
                </Activity>
            </GtkEntry>
        ),
        shown: (widget) => widget.getVisible(),
    },
    {
        name: "a menu button's menu",
        columns: ["omitted", "true", "false", "default true", "default false"],
        isInRoot: false,
        isControlled: true,
        shownAtMount: shownWhenGiven(false),
        shownWhenRemoved: false,
        tree: (cell, held) => (
            <GtkBox>
                <Activity mode={cell.mode}>
                    {cell.isPresent && (
                        <GtkMenuButton
                            ref={holding(held)}
                            label="Menu"
                            tooltipText={cell.tag}
                            onNotifyActive={cell.onUser}
                            {...columnProps("active", cell.column)}
                        >
                            <GtkPopover onClosed={cell.onUser} onNotifyVisible={cell.onUser}>
                                <GtkLabel>Menu content</GtkLabel>
                            </GtkPopover>
                        </GtkMenuButton>
                    )}
                </Activity>
            </GtkBox>
        ),
        shown: (widget) => widget instanceof Gtk.MenuButton && menuPopover(widget).getVisible(),
    },
    {
        name: "a popover below the hidden element",
        columns: ["omitted", "true", "false", "default true", "default false"],
        isInRoot: false,
        isControlled: true,
        shownAtMount: shownWhenGiven(false),
        shownWhenRemoved: false,
        tree: (cell, held) => (
            <GtkBox>
                <Activity mode={cell.mode}>
                    <GtkBox>
                        <GtkEntry text="Anchor">
                            {cell.isPresent && (
                                <GtkPopover
                                    ref={holding(held)}
                                    tooltipText={cell.tag}
                                    onClosed={cell.onUser}
                                    onNotifyVisible={cell.onUser}
                                    {...columnProps("visible", cell.column)}
                                >
                                    <GtkLabel>Popover</GtkLabel>
                                </GtkPopover>
                            )}
                        </GtkEntry>
                    </GtkBox>
                </Activity>
            </GtkBox>
        ),
        shown: (widget) => widget.getVisible(),
    },
    {
        name: "a menu button's menu below the hidden element",
        columns: ["omitted", "true", "false", "default true", "default false"],
        isInRoot: false,
        isControlled: true,
        shownAtMount: shownWhenGiven(false),
        shownWhenRemoved: false,
        tree: (cell, held) => (
            <GtkBox>
                <Activity mode={cell.mode}>
                    <GtkBox>
                        {cell.isPresent && (
                            <GtkMenuButton
                                ref={holding(held)}
                                label="Menu"
                                tooltipText={cell.tag}
                                onNotifyActive={cell.onUser}
                                {...columnProps("active", cell.column)}
                            >
                                <GtkPopover onClosed={cell.onUser} onNotifyVisible={cell.onUser}>
                                    <GtkLabel>Menu content</GtkLabel>
                                </GtkPopover>
                            </GtkMenuButton>
                        )}
                    </GtkBox>
                </Activity>
            </GtkBox>
        ),
        shown: (widget) => widget instanceof Gtk.MenuButton && menuPopover(widget).getVisible(),
    },
];

const isGiven = (column: Column): boolean => column === "true" || column === "false";

const SEQUENCES: Sequence[] = [
    { name: "hide, reveal", whileHidden: () => [] },
    { name: "hide, update, reveal", whileHidden: (column) => [{ column, tag: "second" }] },
    {
        name: "change while hidden, reveal",
        whileHidden: (column) => (column === "omitted" ? null : [{ column: FLIPPED[column], tag: "first" }]),
    },
    {
        name: "omit while hidden, reveal",
        whileHidden: (column) => (isGiven(column) ? [{ column: "omitted", tag: "first" }] : null),
    },
    {
        name: "set false, then omit while hidden, reveal",
        whileHidden: (column) =>
            column === "true"
                ? [
                      { column: "false", tag: "first" },
                      { column: "omitted", tag: "first" },
                  ]
                : null,
    },
];

/**
 * What the row shows after rendering `steps` from `column` had no `Activity` hidden it: a given prop shows its value,
 * a removed one is left as it is when GTKX controls it and reset otherwise, and a default only counts at mount.
 */
const shownAfter = (row: ActivityRow, column: Column, steps: Step[]): boolean =>
    steps.reduce(
        ({ shown, previous }, { column: next }) => ({
            shown: isGiven(next)
                ? next === "true"
                : next === "omitted" && isGiven(previous) && !(row.isControlled && future.v3ControlledRestore)
                  ? row.shownWhenRemoved
                  : shown,
            previous: next,
        }),
        { shown: row.shownAtMount(column), previous: column },
    ).shown;

const expectShown = async (shown: () => boolean, expected: boolean): Promise<void> => {
    await settle();
    await waitFor(() => {
        expect(shown()).toBe(expected);
    });
};

const insertionCases = ACTIVITY_ROWS.flatMap((row) => row.columns.map((column) => ({ row, column })));

const activityCases = ACTIVITY_ROWS.flatMap((row) =>
    row.columns.flatMap((column) =>
        SEQUENCES.flatMap(({ name, whileHidden }) => {
            const steps = whileHidden(column);

            return steps === null ? [] : [{ row, column, sequence: name, steps }];
        }),
    ),
);

describe("an Activity only hides", () => {
    it.each(activityCases)("$row.name, $column: $sequence", async ({ row, column, steps }) => {
        const held: { current: Gtk.Widget | null } = { current: null };
        const onUser = vi.fn();
        const options = row.isInRoot ? { container: rootElement } : {};
        const cell = (overrides: Partial<Cell>): ReactNode =>
            row.tree({ mode: "visible", column, tag: "first", isPresent: true, onUser, ...overrides }, held);
        const shown = (): boolean => row.shown(mounted(held));

        const { rerender } = await render(cell({}), options);
        await expectShown(shown, row.shownAtMount(column));
        onUser.mockClear();

        await rerender(cell({ mode: "hidden" }));
        await expectShown(shown, false);

        for (const step of steps) {
            await rerender(cell({ mode: "hidden", ...step }));
            await expectShown(shown, false);
        }

        await rerender(cell({ ...steps.at(-1) }));

        await expectShown(shown, shownAfter(row, column, steps));
        expect(onUser).not.toHaveBeenCalled();
    });

    it.each(insertionCases)("$row.name, $column: inserted on reveal", async ({ row, column }) => {
        const held: { current: Gtk.Widget | null } = { current: null };
        const onUser = vi.fn();
        const options = row.isInRoot ? { container: rootElement } : {};
        const cell = (overrides: Partial<Cell>): ReactNode =>
            row.tree({ mode: "visible", column, tag: "first", isPresent: false, onUser, ...overrides }, held);
        const shown = (): boolean => row.shown(mounted(held));

        const { rerender } = await render(cell({}), options);
        await settle();
        await rerender(cell({ isPresent: true }));
        await expectShown(shown, row.shownAtMount(column));
        const callsOnInsert = onUser.mock.calls.length;
        const inserted = mounted(held);
        await rerender(cell({ mode: "hidden" }));
        await settle();
        onUser.mockClear();
        await rerender(cell({ isPresent: true, tag: "second" }));

        expect(mounted(held)).not.toBe(inserted);
        await expectShown(shown, row.shownAtMount(column));
        expect(onUser).toHaveBeenCalledTimes(callsOnInsert);
    });
});
