import type { ReactNode, Ref, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import type * as WebKit from "@gtkx/gi/webkit";
import {
    AdwActionRow,
    type AdwActionRowProps,
    AdwBanner,
    AdwBottomSheet,
    AdwButtonRow,
    type AdwButtonRowProps,
    AdwEntryRow,
    type AdwEntryRowProps,
    AdwExpanderRow,
    type AdwExpanderRowProps,
    AdwFlap,
    AdwHeaderBar,
    AdwMessageDialog,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwOverlaySplitView,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesRow,
    type AdwPreferencesRowProps,
    AdwSidebar,
    AdwSplitButton,
    AdwSwitchRow,
    AdwTabBar,
    AdwToast,
    AdwToolbarView,
    AdwViewSwitcherSidebar,
} from "@gtkx/jsx/adw";
import {
    GtkActionBar,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkCenterBox,
    GtkComboBox,
    GtkEntry,
    GtkExpander,
    GtkFrame,
    GtkGestureClick,
    GtkHeaderBar,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkMenuButton,
    GtkOverlay,
    GtkPaned,
    GtkPopover,
    GtkPopoverBin,
    GtkSearchEntry,
    GtkStack,
    GtkStackSwitcher,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { WebKitUserContentManager, WebKitWebView } from "@gtkx/jsx/webkit";
import { createPortal, useApplication } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createApplicationRenderer } from "../helpers/application-render.js";

const renderApplication = createApplicationRenderer("org.gtkx.portaltest");

const mountedRef = <T,>(ref: RefObject<T | null>): T => {
    const widget = ref.current;

    if (widget === null) {
        throw new Error("expected the widget to be mounted");
    }

    return widget;
};

const frames = async (widget: Gtk.Widget, count: number): Promise<void> => {
    await act(
        () =>
            new Promise<void>((resolve) => {
                let remaining = count;

                widget.addTickCallback(() => {
                    remaining -= 1;

                    if (remaining > 0) {
                        return true;
                    }

                    resolve();

                    return false;
                });
            }),
    );
};

const expectPanedStartChild = async (label: string) => {
    const panedRef = createRef<Gtk.Paned>();
    const labelRef = createRef<Gtk.Label>();
    await render(<GtkPaned ref={panedRef} startChild={<GtkLabel ref={labelRef}>{label}</GtkLabel>} />);
    expect(panedRef.current).toContainElement(labelRef.current);
    expect(panedRef.current).toHaveObjectProperty("startChild", labelRef.current);
};

const twoLabelFragment = (firstRef: RefObject<Gtk.Label | null>, secondRef: RefObject<Gtk.Label | null>): ReactNode => (
    <>
        <GtkLabel ref={firstRef}>First</GtkLabel>
        <GtkLabel ref={secondRef}>Second</GtkLabel>
    </>
);

const actionRowInListBox = (
    ref: RefObject<Adw.ActionRow | null>,
    slots: { prefix?: ReactNode; suffix?: ReactNode },
): ReactNode => (
    <GtkListBox>
        <AdwActionRow ref={ref} title="Test Row" prefix={slots.prefix} suffix={slots.suffix} />
    </GtkListBox>
);

const renderActionRowWithPrefixAndSuffix = async (prefixLabel: string, suffixLabel: string) => {
    const rowRef = createRef<Adw.ActionRow>();
    const prefixRef = createRef<Gtk.Label>();
    const suffixRef = createRef<Gtk.Label>();

    await render(
        actionRowInListBox(rowRef, {
            prefix: <GtkLabel ref={prefixRef}>{prefixLabel}</GtkLabel>,
            suffix: <GtkLabel ref={suffixRef}>{suffixLabel}</GtkLabel>,
        }),
    );

    expect(rowRef.current).toContainElement(prefixRef.current);
    expect(rowRef.current).toContainElement(suffixRef.current);

    return { rowRef, prefixRef, suffixRef };
};

const headerBarWithPack = (
    ref: RefObject<Gtk.HeaderBar | null>,
    slots: { start?: ReactNode; end?: ReactNode },
): ReactNode => <GtkHeaderBar ref={ref} start={slots.start} end={slots.end} />;

type UntypedChildHost = {
    name: string;
    typedSlot: string;
    render: (typed: ReactNode, children: ReactNode) => ReactNode;
};

const UNTYPED_CHILD_HOSTS: UntypedChildHost[] = [
    {
        name: "GtkHeaderBar",
        typedSlot: "start",
        render: (typed, children) => <GtkHeaderBar start={typed}>{children}</GtkHeaderBar>,
    },
    {
        name: "AdwHeaderBar",
        typedSlot: "start",
        render: (typed, children) => <AdwHeaderBar start={typed}>{children}</AdwHeaderBar>,
    },
    {
        name: "GtkActionBar",
        typedSlot: "start",
        render: (typed, children) => <GtkActionBar start={typed}>{children}</GtkActionBar>,
    },
    {
        name: "AdwActionRow",
        typedSlot: "suffix",
        render: (typed, children) => (
            <GtkListBox>
                <AdwActionRow title="Row" suffix={typed}>
                    {children}
                </AdwActionRow>
            </GtkListBox>
        ),
    },
    {
        name: "AdwSwitchRow",
        typedSlot: "suffix",
        render: (typed, children) => (
            <GtkListBox>
                <AdwSwitchRow title="Row" suffix={typed}>
                    {children}
                </AdwSwitchRow>
            </GtkListBox>
        ),
    },
    {
        name: "AdwEntryRow",
        typedSlot: "suffix",
        render: (typed, children) => (
            <GtkListBox>
                <AdwEntryRow title="Row" suffix={typed}>
                    {children}
                </AdwEntryRow>
            </GtkListBox>
        ),
    },
];

const toolbarWithBar = (
    ref: RefObject<Adw.ToolbarView | null>,
    bar: { top?: ReactNode; bottom?: ReactNode },
    content: ReactNode,
): ReactNode => (
    <AdwToolbarView ref={ref} top={bar.top} bottom={bar.bottom}>
        {content}
    </AdwToolbarView>
);

const renderToolbarWithSingleBar = async (bar: { top?: ReactNode; bottom?: ReactNode }) => {
    const toolbarRef = createRef<Adw.ToolbarView>();
    const contentRef = createRef<Gtk.Label>();
    await render(toolbarWithBar(toolbarRef, bar, <GtkLabel ref={contentRef}>Content</GtkLabel>));

    return { toolbarRef, contentRef };
};

const expectTwoLabelSlotMounts = async (build: (labels: ReactNode) => ReactNode): Promise<void> => {
    const firstRef = createRef<Gtk.Label>();
    const secondRef = createRef<Gtk.Label>();
    await render(build(twoLabelFragment(firstRef, secondRef)));
    const first = mountedRef(firstRef);
    const second = mountedRef(secondRef);
    expect(first).toBeRooted();
    expect(second).toBeRooted();
    expect(first.getParent()).toBe(second.getParent());
};

const expectIndividualChildRemoval = async (
    renderApp: (hasSecond: boolean) => ReactNode,
    firstRef: RefObject<Gtk.Label | null>,
    secondRef: RefObject<Gtk.Label | null>,
) => {
    const { rerender } = await render(renderApp(true));
    const first = mountedRef(firstRef);
    const second = mountedRef(secondRef);
    const parent = first.getParent();
    expect(first).toBeRooted();
    expect(second).toBeRooted();
    expect(second.getParent()).toBe(parent);
    await rerender(renderApp(false));
    expect(firstRef.current).toBe(first);
    expect(first.getParent()).toBe(parent);
    expect(first).toBeRooted();
    expect(secondRef.current).toBeNull();
    expect(second.getParent()).toBeNull();
};

function SwapKeyedApp({
    headerBarRef,
    shouldShowBack,
}: {
    headerBarRef: RefObject<Gtk.HeaderBar | null>;
    shouldShowBack: boolean;
}) {
    return (
        <GtkHeaderBar
            ref={headerBarRef}
            start={
                <>
                    {shouldShowBack ? <GtkButton key="back" label="Back" /> : <GtkButton key="search" label="Search" />}
                    <GtkButton label="Delete" />
                </>
            }
        />
    );
}

function App({ order }: { order: "ab" | "ba" }) {
    return (
        <GtkHeaderBar
            start={
                order === "ab" ? (
                    <>
                        <GtkButton key="a" label="A" />
                        <GtkButton key="b" label="B" />
                    </>
                ) : (
                    <>
                        <GtkButton key="b" label="B" />
                        <GtkButton key="a" label="A" />
                    </>
                )
            }
        />
    );
}

const Portal = ({ children, portalKey }: { children: ReactNode; portalKey?: string | undefined }) => {
    const app = useApplication();

    return <>{createPortal(children, app, portalKey)}</>;
};

const plainBox = (ref: Ref<Gtk.Box>): ReactNode => <GtkBox ref={ref} orientation={Gtk.Orientation.VERTICAL} />;

const stackChildOrder = (stack: Gtk.Stack): string[] => {
    const names: string[] = [];
    let child = stack.getFirstChild();

    while (child !== null) {
        if (child instanceof Gtk.Label) {
            names.push(child.getLabel());
        }

        child = child.getNextSibling();
    }

    return names;
};

const renderPortalIntoBox = async (
    content: (box: Gtk.Box) => ReactNode,
    boxTree: (ref: Ref<Gtk.Box>) => ReactNode = plainBox,
): Promise<Gtk.Box> => {
    const boxRef = createRef<Gtk.Box>();

    function App() {
        const box = boxRef.current;

        return (
            <>
                {boxTree(boxRef)}
                {box && content(box)}
            </>
        );
    }

    const { rerender } = await render(<App />);
    await rerender(<App />);

    return boxRef.current as Gtk.Box;
};

const renderPortalWindow = (title: string, portalKey?: string) =>
    renderApplication(
        <Portal portalKey={portalKey}>
            <GtkApplicationWindow title={title} />
        </Portal>,
    );

function OptionalPortal({ shouldShowPortal }: { shouldShowPortal: boolean }) {
    const app = useApplication();

    return <>{shouldShowPortal && createPortal(<GtkApplicationWindow title="Portal" />, app)}</>;
}

const CITIES = ["Paris", "Prague", "Rome"];
function CitySearch() {
    const [text, setText] = useState("");
    const matches = CITIES.filter((city) => text !== "" && city.startsWith(text));

    return (
        <GtkEntry onChanged={(entry) => setText(entry.getText())}>
            {matches.length > 0 && (
                <GtkPopover visible autohide={false}>
                    <GtkListBox>
                        {matches.map((city) => (
                            <GtkListBoxRow key={city}>
                                <GtkLabel>{city}</GtkLabel>
                            </GtkListBoxRow>
                        ))}
                    </GtkListBox>
                </GtkPopover>
            )}
        </GtkEntry>
    );
}

function TitledPortal({ title }: { title: string }) {
    const app = useApplication();

    return <>{createPortal(<GtkApplicationWindow title={title} />, app)}</>;
}

describe("render - Slot", () => {
    it("unparents a popover when its widget subtree unmounts", async () => {
        const entryRef = createRef<Gtk.Entry>();
        const popoverRef = createRef<Gtk.Popover>();
        const { unmount } = await render(
            <GtkBox>
                <GtkEntry ref={entryRef}>
                    <GtkPopover ref={popoverRef} />
                </GtkEntry>
            </GtkBox>,
        );
        const entry = entryRef.current;
        const popover = popoverRef.current;

        if (entry === null || popover === null) {
            throw new Error("expected the entry and popover to be mounted");
        }

        expect(popover.getParent()).toBe(entry);
        await unmount();
        expect(popover.getParent()).toBeNull();
    });

    it("attaches a popover to the button it is placed in", async () => {
        const buttonRef = createRef<Gtk.Button>();
        const popoverRef = createRef<Gtk.Popover>();
        const app = (open: boolean) => (
            <GtkButton ref={buttonRef} label="Details">
                <GtkPopover ref={popoverRef} visible={open}>
                    <GtkLabel>Button details</GtkLabel>
                </GtkPopover>
            </GtkButton>
        );
        const { rerender } = await render(app(false));
        const button = mountedRef(buttonRef);

        expect(mountedRef(popoverRef).getParent()).toBe(button);
        await rerender(app(true));
        expect(await screen.findByText("Button details")).toBeRooted();
        expect(button.getLabel()).toBe("Details");
    });

    it("shows a popover rendered open once its window is on screen", async () => {
        const popoverRef = createRef<Gtk.Popover>();
        await render(
            <GtkEntry>
                <GtkPopover ref={popoverRef} visible>
                    <GtkLabel>Suggestions</GtkLabel>
                </GtkPopover>
            </GtkEntry>,
        );

        expect(await screen.findByText("Suggestions")).toBeRooted();
        await waitFor(() => {
            expect(popoverRef.current?.getMapped()).toBe(true);
        });
    });

    it("keeps a popover open when its content mounts with it", async () => {
        await render(<CitySearch />);
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX), "P");

        expect(await screen.findByText("Prague")).toBeRooted();
    });

    it("sets slot child via ReactNode prop", async () => {
        const headerBarRef = createRef<Gtk.HeaderBar>();
        const titleRef = createRef<Gtk.Label>();

        await render(
            <GtkHeaderBar ref={headerBarRef} titleWidget={<GtkLabel ref={titleRef}>Custom Title</GtkLabel>} />,
        );

        expect(headerBarRef.current).toContainElement(titleRef.current);
        expect(headerBarRef.current).toHaveObjectProperty("titleWidget", titleRef.current);
    });

    it("calls setSlotName(widget) on parent", async () => {
        await expectPanedStartChild("Start Content");
    });

    it("accepts a constructed widget instance through a slot prop", async () => {
        const headerBarRef = createRef<Gtk.HeaderBar>();
        const title = new Gtk.Label({ label: "Imperative Title" });
        await render(<GtkHeaderBar ref={headerBarRef} titleWidget={title} />);
        expect(headerBarRef.current).toHaveObjectProperty("titleWidget", title);
    });

    it("clears slot when child removed", async () => {
        const headerBarRef = createRef<Gtk.HeaderBar>();
        const titleRef = createRef<Gtk.Label>();

        function App({ shouldShowTitle }: { shouldShowTitle: boolean }) {
            return (
                <GtkHeaderBar
                    ref={headerBarRef}
                    titleWidget={shouldShowTitle ? <GtkLabel ref={titleRef}>Title</GtkLabel> : undefined}
                />
            );
        }

        const { rerender } = await render(<App shouldShowTitle />);
        const headerBar = mountedRef(headerBarRef);
        const title = mountedRef(titleRef);
        expect(headerBar).toContainElement(title);
        expect(headerBar.getTitleWidget()).toBe(title);
        await rerender(<App shouldShowTitle={false} />);
        expect(headerBarRef.current).toBe(headerBar);
        expect(headerBar.getTitleWidget()).toBeNull();
        expect(titleRef.current).toBeNull();
        expect(title.getParent()).toBeNull();
    });

    it("updates slot when child changes", async () => {
        const headerBarRef = createRef<Gtk.HeaderBar>();
        const label1Ref = createRef<Gtk.Label>();
        const label2Ref = createRef<Gtk.Label>();

        function App({ isFirst }: { isFirst: boolean }) {
            return (
                <GtkHeaderBar
                    ref={headerBarRef}
                    titleWidget={
                        isFirst ? (
                            <GtkLabel ref={label1Ref} key="first">
                                First Title
                            </GtkLabel>
                        ) : (
                            <GtkLabel ref={label2Ref} key="second">
                                Second Title
                            </GtkLabel>
                        )
                    }
                />
            );
        }

        const { rerender } = await render(<App isFirst={true} />);
        const headerBar = mountedRef(headerBarRef);
        const first = mountedRef(label1Ref);
        expect(headerBar).toContainElement(first);
        expect(headerBar.getTitleWidget()).toBe(first);
        await rerender(<App isFirst={false} />);
        expect(headerBarRef.current).toBe(headerBar);
        expect(headerBar).toContainElement(label2Ref.current);
        expect(headerBar.getTitleWidget()).toBe(label2Ref.current);
        expect(label1Ref.current).toBeNull();
        expect(first.getParent()).toBeNull();
    });

    it("handles Paned.StartChild slot", async () => {
        await expectPanedStartChild("Start Child");
    });

    it("handles MenuButton.Popover slot", async () => {
        const menuButtonRef = createRef<Gtk.MenuButton>();
        const popoverRef = createRef<Gtk.Popover>();

        await render(
            <GtkMenuButton
                ref={menuButtonRef}
                popover={
                    <GtkPopover ref={popoverRef}>
                        <GtkLabel>Popover Content</GtkLabel>
                    </GtkPopover>
                }
            />,
        );

        expect(menuButtonRef.current).toContainElement(popoverRef.current);
        expect(menuButtonRef.current).toHaveObjectProperty("popover", popoverRef.current);
    });

    it("opens a JSX popover without replacing its menu button's label", async () => {
        const menuButtonRef = createRef<Gtk.MenuButton>();
        const popoverRef = createRef<Gtk.Popover>();
        await render(
            <GtkMenuButton ref={menuButtonRef} label="Open">
                <GtkPopover ref={popoverRef}>
                    <GtkButton label="Popover action" />
                </GtkPopover>
            </GtkMenuButton>,
        );
        expect(menuButtonRef.current?.getLabel()).toBe("Open");
        expect(menuButtonRef.current?.getPopover()).toBe(popoverRef.current);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON));
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Popover action" })).toBeRooted();
        expect(popoverRef.current?.getMapped()).toBe(true);
    });

    it("keeps a custom menu button face while replacing and removing its JSX popover", async () => {
        const menuButtonRef = createRef<Gtk.MenuButton>();
        const faceRef = createRef<Gtk.Label>();
        const popoverRef = createRef<Gtk.Popover>();
        const app = (version: number | null) => (
            <GtkMenuButton ref={menuButtonRef}>
                <GtkLabel ref={faceRef}>Custom face</GtkLabel>
                {version !== null && (
                    <GtkPopover key={version} ref={popoverRef}>
                        <GtkButton label={`Action ${version}`} />
                    </GtkPopover>
                )}
            </GtkMenuButton>
        );
        const { rerender } = await render(app(0));
        const face = faceRef.current;
        const originalPopover = popoverRef.current;
        expect(menuButtonRef.current?.getChild()).toBe(face);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON));
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Action 0" })).toBeRooted();
        await act(() => popoverRef.current?.popdown());
        await rerender(app(1));
        expect(menuButtonRef.current?.getChild()).toBe(face);
        expect(menuButtonRef.current?.getPopover()).toBe(popoverRef.current);
        expect(popoverRef.current).not.toBe(originalPopover);
        expect(originalPopover?.getParent()).toBeNull();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON));
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Action 1" })).toBeRooted();
        await rerender(app(null));
        expect(menuButtonRef.current?.getChild()).toBe(face);
        expect(menuButtonRef.current?.getPopover()).toBeNull();
    });

    it("handles multiple slots on same parent", async () => {
        const panedRef = createRef<Gtk.Paned>();
        const startRef = createRef<Gtk.Label>();
        const endRef = createRef<Gtk.Label>();

        await render(
            <GtkPaned
                ref={panedRef}
                startChild={<GtkLabel ref={startRef}>Start</GtkLabel>}
                endChild={<GtkLabel ref={endRef}>End</GtkLabel>}
            />,
        );

        expect(panedRef.current).toContainElement(startRef.current);
        expect(panedRef.current).toContainElement(endRef.current);
        expect(panedRef.current).toHaveObjectProperty("startChild", startRef.current);
        expect(panedRef.current).toHaveObjectProperty("endChild", endRef.current);
    });

    it("builds an element given to a construct-only prop before its parent and passes it at construction", async () => {
        const webViewRef = createRef<WebKit.WebView>();
        const managerRef = createRef<WebKit.UserContentManager>();
        const messages: string[] = [];
        const received = Promise.withResolvers<void>();

        await render(
            <WebKitWebView
                ref={webViewRef}
                userContentManager={
                    <WebKitUserContentManager
                        ref={managerRef}
                        onScriptMessageReceived={(value) => {
                            messages.push(value.toString());
                            received.resolve();
                        }}
                    />
                }
            />,
        );

        const manager = mountedRef(managerRef);
        expect(mountedRef(webViewRef).getUserContentManager()).toBe(manager);

        await act(() => {
            manager.registerScriptMessageHandler("probe", null);
            mountedRef(webViewRef).loadHtml(
                "<script>window.webkit.messageHandlers.probe.postMessage('ready')</script>",
                null,
            );
        });
        await received.promise;

        expect(messages).toEqual(["ready"]);
    });

    it("rejects replacing the element of a construct-only prop after construction", async () => {
        function App({ manager }: { manager: string }) {
            return <WebKitWebView userContentManager={<WebKitUserContentManager key={manager} />} />;
        }

        const { rerender } = await render(<App manager="first" />);
        await expect(rerender(<App manager="second" />)).rejects.toThrow();
    });
});

describe("render - ContainerProp", () => {
    describe("AdwActionRow (prefix/suffix)", () => {
        it("creates ActionRow widget", async () => {
            const ref = createRef<Adw.ActionRow>();

            await render(
                <GtkListBox>
                    <AdwActionRow ref={ref} title="Test Row" />
                </GtkListBox>,
            );

            expect(ref.current).not.toBeNull();
        });

        it("appends prefix and suffix children", async () => {
            const { rowRef, prefixRef, suffixRef } = await renderActionRowWithPrefixAndSuffix("First", "Second");
            expect(rowRef.current).not.toBeNull();
            expect(prefixRef.current).not.toBeNull();
            expect(suffixRef.current).not.toBeNull();
        });

        it("removes suffix children while retaining the first", async () => {
            const rowRef = createRef<Adw.ActionRow>();
            const firstRef = createRef<Gtk.Label>();
            const labelRefs = [firstRef, createRef<Gtk.Label>(), createRef<Gtk.Label>()];

            function App({ count }: { count: number }) {
                return (
                    <GtkListBox>
                        <AdwActionRow
                            ref={rowRef}
                            title="Test Row"
                            suffix={Array.from({ length: count }, (_, i) => (
                                <GtkLabel key={`suffix-label-${String(i)}`} ref={labelRefs[i]}>
                                    Label {i}
                                </GtkLabel>
                            ))}
                        />
                    </GtkListBox>
                );
            }

            const { rerender } = await render(<App count={3} />);
            const row = mountedRef(rowRef);
            const first = mountedRef(firstRef);
            const labels = labelRefs.map(mountedRef);
            for (const label of labels) {
                expect(row).toContainElement(label);
            }
            await rerender(<App count={1} />);
            expect(rowRef.current).toBe(row);
            expect(firstRef.current).toBe(first);
            expect(row).toContainElement(first);
            for (const label of labels.slice(1)) {
                expect(label.getParent()).toBeNull();
            }
            expect(labelRefs[1]?.current).toBeNull();
            expect(labelRefs[2]?.current).toBeNull();
        });

        it("offers prefix and suffix only on the rows that place them", () => {
            expectTypeOf<AdwActionRowProps>().toHaveProperty("prefix");
            expectTypeOf<AdwActionRowProps>().toHaveProperty("suffix");
            expectTypeOf<AdwEntryRowProps>().toHaveProperty("prefix");
            expectTypeOf<AdwEntryRowProps>().toHaveProperty("suffix");
            expectTypeOf<AdwExpanderRowProps>().toHaveProperty("prefix");
            expectTypeOf<AdwExpanderRowProps>().toHaveProperty("suffix");
            expectTypeOf<AdwPreferencesRowProps>().not.toHaveProperty("prefix");
            expectTypeOf<AdwPreferencesRowProps>().not.toHaveProperty("suffix");
            expectTypeOf<AdwButtonRowProps>().not.toHaveProperty("prefix");
            expectTypeOf<AdwButtonRowProps>().not.toHaveProperty("suffix");
        });

        it.each([
            { name: "AdwPreferencesRow", slot: "prefix" },
            { name: "AdwPreferencesRow", slot: "suffix" },
            { name: "AdwButtonRow", slot: "prefix" },
            { name: "AdwButtonRow", slot: "suffix" },
        ])("rejects a $slot passed to $name without types", async ({ name, slot }) => {
            const Row = name === "AdwButtonRow" ? AdwButtonRow : AdwPreferencesRow;
            await expect(
                render(
                    <GtkListBox>
                        <Row title="Autosave" {...{ [slot]: <GtkLabel label="Unplaced" /> }} />
                    </GtkListBox>,
                ),
            ).rejects.toThrow();
        });

        it("rejects a default child of AdwButtonRow instead of replacing the row's own content", async () => {
            await expect(
                render(
                    <GtkListBox>
                        <AdwButtonRow title="Autosave">
                            <GtkButton label="Reset" />
                        </AdwButtonRow>
                    </GtkListBox>,
                ),
            ).rejects.toThrow();
        });

        it("adds child as prefix via prefix", async () => {
            const rowRef = createRef<Adw.ActionRow>();
            const prefixRef = createRef<Gtk.Label>();
            await render(actionRowInListBox(rowRef, { prefix: <GtkLabel ref={prefixRef}>Prefix</GtkLabel> }));
            expect(rowRef.current).toContainElement(prefixRef.current);
        });

        it("adds child as suffix via suffix", async () => {
            const rowRef = createRef<Adw.ActionRow>();
            const suffixRef = createRef<Gtk.Label>();
            await render(actionRowInListBox(rowRef, { suffix: <GtkLabel ref={suffixRef}>Suffix</GtkLabel> }));
            expect(rowRef.current).toContainElement(suffixRef.current);
        });

        it("combines prefix and suffix", async () => {
            const { prefixRef, suffixRef } = await renderActionRowWithPrefixAndSuffix("Prefix", "Suffix");
            expect(prefixRef.current).not.toBeNull();
            expect(suffixRef.current).not.toBeNull();
        });

        it("removes prefix child", async () => {
            const rowRef = createRef<Adw.ActionRow>();
            const prefixRef = createRef<Gtk.Label>();
            const alwaysRef = createRef<Gtk.Label>();

            function App({ shouldShowPrefix }: { shouldShowPrefix: boolean }) {
                return actionRowInListBox(rowRef, {
                    prefix: shouldShowPrefix ? <GtkLabel ref={prefixRef}>Prefix</GtkLabel> : null,
                    suffix: <GtkLabel ref={alwaysRef}>Always</GtkLabel>,
                });
            }

            const { rerender } = await render(<App shouldShowPrefix={true} />);
            const row = mountedRef(rowRef);
            const prefix = mountedRef(prefixRef);
            const always = mountedRef(alwaysRef);
            expect(row).toContainElement(prefix);
            expect(row).toContainElement(always);
            await rerender(<App shouldShowPrefix={false} />);
            expect(rowRef.current).toBe(row);
            expect(prefixRef.current).toBeNull();
            expect(prefix.getParent()).toBeNull();
            expect(alwaysRef.current).toBe(always);
            expect(row).toContainElement(always);
        });

        it("adds multiple children as prefix via prefix", async () => {
            await expectTwoLabelSlotMounts((labels) =>
                actionRowInListBox(createRef<Adw.ActionRow>(), { prefix: labels }),
            );
        });

        it("adds multiple children as suffix via suffix", async () => {
            await expectTwoLabelSlotMounts((labels) =>
                actionRowInListBox(createRef<Adw.ActionRow>(), { suffix: labels }),
            );
        });

        it("removes individual children from prefix", async () => {
            const rowRef = createRef<Adw.ActionRow>();
            const firstRef = createRef<Gtk.Label>();
            const secondRef = createRef<Gtk.Label>();

            await expectIndividualChildRemoval(
                (hasSecond) => (
                    <GtkListBox>
                        <AdwActionRow
                            ref={rowRef}
                            title="Test Row"
                            prefix={
                                <>
                                    <GtkLabel ref={firstRef}>First</GtkLabel>
                                    {hasSecond && <GtkLabel ref={secondRef}>Second</GtkLabel>}
                                </>
                            }
                        />
                    </GtkListBox>
                ),
                firstRef,
                secondRef,
            );
        });
    });

    describe("AdwExpanderRow (children/suffix)", () => {
        it("creates ExpanderRow widget", async () => {
            const ref = createRef<Adw.ExpanderRow>();
            await render(<AdwExpanderRow ref={ref} title="Test" />);
            expect(ref.current).not.toBeNull();
            expect(screen.getByText("Test")).toBeRooted();
        });

        it("updates title when prop changes", async () => {
            const ref = createRef<Adw.ExpanderRow>();

            function App({ title }: { title: string }) {
                return <AdwExpanderRow ref={ref} title={title} />;
            }

            const { rerender } = await render(<App title="Initial" />);
            expect(ref.current).toHaveObjectProperty("title", "Initial");
            await rerender(<App title="Updated" />);
            expect(ref.current).toHaveObjectProperty("title", "Updated");
        });

        it("adds prefix and suffix widgets via compound components", async () => {
            await render(
                <AdwExpanderRow
                    title="Row"
                    prefix={<GtkButton label="Prefix" />}
                    suffix={<GtkButton label="Suffix" />}
                />,
            );

            expect(screen.getByText("Prefix")).toAppearBefore(screen.getByText("Suffix"));
        });

        it("adds nested rows to ExpanderRow", async () => {
            const rowRef = createRef<Adw.ActionRow>();

            await render(
                <AdwExpanderRow expanded title="Settings">
                    <AdwActionRow ref={rowRef} title="Option 1" />
                </AdwExpanderRow>,
            );

            expect(rowRef.current).toContainElement(await screen.findByText("Option 1"));
        });

        it("adds multiple rows", async () => {
            await render(
                <AdwExpanderRow expanded title="Settings">
                    <AdwActionRow title="Option 1" />
                    <AdwActionRow title="Option 2" />
                </AdwExpanderRow>,
            );

            expect(await screen.findByText("Option 1")).toAppearBefore(await screen.findByText("Option 2"));
        });

        it("removes nested rows when unmounted", async () => {
            const expanderRef = createRef<Adw.ExpanderRow>();
            const alwaysRef = createRef<Adw.ActionRow>();
            const conditionalRef = createRef<Adw.ActionRow>();

            function App({ shouldShowRow }: { shouldShowRow: boolean }) {
                return (
                    <AdwExpanderRow ref={expanderRef} expanded title="Settings">
                        <AdwActionRow ref={alwaysRef} title="Always" />
                        {shouldShowRow && <AdwActionRow ref={conditionalRef} title="Conditional" />}
                    </AdwExpanderRow>
                );
            }

            const { rerender } = await render(<App shouldShowRow={true} />);
            const expander = mountedRef(expanderRef);
            const always = mountedRef(alwaysRef);
            const conditional = mountedRef(conditionalRef);
            expect(expander).toContainElement(always);
            expect(expander).toContainElement(conditional);
            await rerender(<App shouldShowRow={false} />);
            expect(expanderRef.current).toBe(expander);
            expect(alwaysRef.current).toBe(always);
            expect(expander).toContainElement(always);
            expect(conditionalRef.current).toBeNull();
            expect(conditional.getParent()).toBeNull();
            expect(within(expander).queryByText("Conditional")).toBeNull();
        });

        it("removes a child that is not a row together with the row that holds it", async () => {
            const expanderRef = createRef<Adw.ExpanderRow>();

            function App({ shouldShowLabel }: { shouldShowLabel: boolean }) {
                return (
                    <AdwExpanderRow ref={expanderRef} expanded title="Settings">
                        {shouldShowLabel && <GtkLabel label="Nested" />}
                        <AdwActionRow title="Option" />
                    </AdwExpanderRow>
                );
            }

            const { rerender } = await render(<App shouldShowLabel={true} />);
            const queries = within(mountedRef(expanderRef));
            expect(await queries.findByText("Nested")).toBeRooted();
            await rerender(<App shouldShowLabel={false} />);
            expect(queries.queryByText("Nested")).toBeNull();
            expect(queries.getByText("Option")).toBeRooted();
        });

        it("releases children that are not rows when unmounted", async () => {
            const expanderRef = createRef<Adw.ExpanderRow>();
            const labelRef = createRef<Gtk.Label>();
            const { unmount } = await render(
                <AdwExpanderRow ref={expanderRef} title="Advanced">
                    <GtkLabel ref={labelRef} label="Nested" />
                </AdwExpanderRow>,
            );
            const expander = mountedRef(expanderRef);
            const label = mountedRef(labelRef);
            await unmount();
            expect(expander).not.toContainElement(label);
        });

        it("orders rows and other children as they move, arrive and leave", async () => {
            const expanderRef = createRef<Adw.ExpanderRow>();

            function App({ names }: { names: string[] }) {
                return (
                    <AdwExpanderRow ref={expanderRef} expanded title="Settings">
                        {names.map((name) =>
                            name.startsWith("Row") ? (
                                <AdwActionRow key={name} title={name} />
                            ) : (
                                <GtkLabel key={name} label={name} />
                            ),
                        )}
                    </AdwExpanderRow>
                );
            }

            const { rerender } = await render(<App names={["Label A", "Row B", "Label C"]} />);
            const queries = within(mountedRef(expanderRef));
            await rerender(<App names={["Label C", "Row D", "Label A", "Row B"]} />);
            expect(queries.getByText("Label C")).toAppearBefore(queries.getByText("Row D"));
            expect(queries.getByText("Row D")).toAppearBefore(queries.getByText("Label A"));
            expect(queries.getByText("Label A")).toAppearBefore(queries.getByText("Row B"));
            await rerender(<App names={["Row B"]} />);
            expect(queries.queryByText("Label A")).toBeNull();
            expect(queries.queryByText("Label C")).toBeNull();
            expect(queries.queryByText("Row D")).toBeNull();
            expect(queries.getByText("Row B")).toBeRooted();
        });

        it.each([
            { change: "a row inserted before it", titles: ["Inserted", "Name", "Email"] },
            { change: "a reorder", titles: ["Email", "Name"] },
        ])("keeps the focus of an entry row across $change", async ({ titles }) => {
            const nameRef = createRef<Adw.EntryRow>();

            function App({ titles }: { titles: string[] }) {
                return (
                    <AdwExpanderRow expanded title="Account">
                        {titles.map((title) => (
                            <AdwEntryRow key={title} ref={title === "Name" ? nameRef : null} title={title} />
                        ))}
                    </AdwExpanderRow>
                );
            }

            const { rerender } = await render(<App titles={["Name", "Email"]} />);
            const text = within(mountedRef(nameRef)).getByRole(Gtk.AccessibleRole.TEXT_BOX);
            await userEvent.type(text, "Ada");
            expect(text).toHaveFocus();
            await rerender(<App titles={titles} />);
            await frames(text, 2);
            expect(text).toHaveFocus();
            expect(text).not.toHaveSelection();
        });

        it("adds action widgets to ExpanderRow", async () => {
            await render(<AdwExpanderRow title="Group" suffix={<GtkButton label="Action" />} />);
            expect(screen.getByText("Action")).toBeRooted();
        });

        it("adds multiple action widgets", async () => {
            await render(
                <AdwExpanderRow
                    title="Group"
                    suffix={
                        <>
                            <GtkButton label="Action 1" />
                            <GtkButton label="Action 2" />
                        </>
                    }
                />,
            );

            expect(screen.getByText("Action 1")).toBeRooted();
            expect(screen.getByText("Action 2")).toBeRooted();
            expect(screen.getAllByRole(Gtk.AccessibleRole.BUTTON)).toHaveLength(2);
        });

        it("handles multiple rows and suffixes together", async () => {
            const ref = createRef<Adw.ExpanderRow>();

            await render(
                <AdwExpanderRow
                    ref={ref}
                    expanded
                    title="Complex"
                    suffix={
                        <>
                            <GtkButton label="Action 1" />
                            <GtkButton label="Action 2" />
                        </>
                    }
                >
                    <AdwActionRow title="Row 1" />
                    <AdwActionRow title="Row 2" />
                    <AdwActionRow title="Row 3" />
                </AdwExpanderRow>,
            );

            const expander = mountedRef(ref);
            const queries = within(expander);
            const first = await queries.findByText("Row 1");
            const second = await queries.findByText("Row 2");
            const third = await queries.findByText("Row 3");
            expect(first).toAppearBefore(second);
            expect(second).toAppearBefore(third);
            expect(queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Action 1" })).toBeRooted();
            expect(queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Action 2" })).toBeRooted();
        });
    });

    describe("GtkHeaderBar (start/end)", () => {
        it("packs child at start via start", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const startRef = createRef<Gtk.Label>();
            await render(headerBarWithPack(headerBarRef, { start: <GtkLabel ref={startRef}>Start</GtkLabel> }));
            expect(headerBarRef.current).toContainElement(startRef.current);
            expect(screen.getByText("Start")).toBeRooted();
        });

        it("packs child at end via end", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const endRef = createRef<Gtk.Label>();
            await render(headerBarWithPack(headerBarRef, { end: <GtkLabel ref={endRef}>End</GtkLabel> }));
            expect(headerBarRef.current).toContainElement(endRef.current);
            expect(screen.getByText("End")).toBeRooted();
        });

        it("combines start and end", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const startRef = createRef<Gtk.Label>();
            const endRef = createRef<Gtk.Label>();

            await render(
                headerBarWithPack(headerBarRef, {
                    start: <GtkLabel ref={startRef}>Start</GtkLabel>,
                    end: <GtkLabel ref={endRef}>End</GtkLabel>,
                }),
            );

            expect(headerBarRef.current).toContainElement(startRef.current);
            expect(headerBarRef.current).toContainElement(endRef.current);
        });

        it("removes packed child", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const startRef = createRef<Gtk.Label>();
            const alwaysRef = createRef<Gtk.Label>();

            function App({ shouldShowStart }: { shouldShowStart: boolean }) {
                return (
                    <GtkHeaderBar
                        ref={headerBarRef}
                        titleWidget={<GtkLabel ref={alwaysRef}>Always</GtkLabel>}
                        start={shouldShowStart ? <GtkLabel ref={startRef}>Start</GtkLabel> : null}
                    />
                );
            }

            const { rerender } = await render(<App shouldShowStart={true} />);
            const headerBar = mountedRef(headerBarRef);
            const start = mountedRef(startRef);
            const always = mountedRef(alwaysRef);
            expect(headerBar).toContainElement(start);
            expect(headerBar).toContainElement(always);
            await rerender(<App shouldShowStart={false} />);
            expect(headerBarRef.current).toBe(headerBar);
            expect(startRef.current).toBeNull();
            expect(start.getParent()).toBeNull();
            expect(alwaysRef.current).toBe(always);
            expect(headerBar).toContainElement(always);
        });

        it("packs multiple children at start via start", async () => {
            await expectTwoLabelSlotMounts((labels) =>
                headerBarWithPack(createRef<Gtk.HeaderBar>(), { start: labels }),
            );
        });

        it("packs multiple children at end via end", async () => {
            await expectTwoLabelSlotMounts((labels) => headerBarWithPack(createRef<Gtk.HeaderBar>(), { end: labels }));
        });

        it("swaps keyed children in start without duplication", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const { rerender } = await render(<SwapKeyedApp headerBarRef={headerBarRef} shouldShowBack={false} />);
            const headerBar = headerBarRef.current;

            if (headerBar === null) {
                throw new Error("expected the header bar to be mounted");
            }

            const queries = within(headerBar);
            const search = queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Search" });
            const retainedButton = queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Delete" });
            const initialCount = queries.getAllByRole(Gtk.AccessibleRole.BUTTON).length;
            await rerender(<SwapKeyedApp headerBarRef={headerBarRef} shouldShowBack={true} />);
            expect(headerBarRef.current).toBe(headerBar);
            const back = queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" });
            expect(queries.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Search" })).toBeNull();
            expect(search.getParent()).toBeNull();
            expect(queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Delete" })).toBe(retainedButton);
            expect(queries.getAllByRole(Gtk.AccessibleRole.BUTTON)).toHaveLength(initialCount);
            await rerender(<SwapKeyedApp headerBarRef={headerBarRef} shouldShowBack={false} />);
            expect(queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Search" })).toBeRooted();
            expect(queries.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" })).toBeNull();
            expect(back.getParent()).toBeNull();
            expect(queries.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Delete" })).toBe(retainedButton);
            expect(queries.getAllByRole(Gtk.AccessibleRole.BUTTON)).toHaveLength(initialCount);
        });

        it("reorders children in start via insertBefore", async () => {
            const { rerender } = await render(<App order="ab" />);
            expect(screen.getByText("A")).toAppearBefore(screen.getByText("B"));
            await rerender(<App order="ba" />);
            expect(screen.getByText("B")).toAppearBefore(screen.getByText("A"));
        });

        it("removes individual children from start", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const firstRef = createRef<Gtk.Label>();
            const secondRef = createRef<Gtk.Label>();

            await expectIndividualChildRemoval(
                (hasSecond) => (
                    <GtkHeaderBar
                        ref={headerBarRef}
                        start={
                            <>
                                <GtkLabel ref={firstRef}>First</GtkLabel>
                                {hasSecond && <GtkLabel ref={secondRef}>Second</GtkLabel>}
                            </>
                        }
                    />
                ),
                firstRef,
                secondRef,
            );
        });

        it("rejects a child passed under a method name such as packStart", async () => {
            await expect(
                // @ts-expect-error packStart is a Gtk.HeaderBar method, not a prop
                render(<GtkHeaderBar packStart={<GtkLabel>Start</GtkLabel>} />),
            ).rejects.toThrow();
        });

        it("rejects a child passed under a name that is neither a prop nor a method", async () => {
            await expect(
                // @ts-expect-error titelWidget is a typo of titleWidget
                render(<GtkHeaderBar titelWidget={<GtkLabel>Title</GtkLabel>} />),
            ).rejects.toThrow();
        });
    });

    describe("GtkActionBar (center)", () => {
        it("places a widget in the middle of the bar via center", async () => {
            const barRef = createRef<Gtk.ActionBar>();
            const centerRef = createRef<Gtk.Label>();

            await render(
                <GtkActionBar
                    ref={barRef}
                    start={<GtkLabel>Start</GtkLabel>}
                    center={<GtkLabel ref={centerRef}>Center</GtkLabel>}
                    end={<GtkLabel>End</GtkLabel>}
                />,
            );

            expect(mountedRef(barRef).getCenterWidget()).toBe(mountedRef(centerRef));
            expect(screen.getByText("Start")).toAppearBefore(screen.getByText("Center"));
            expect(screen.getByText("Center")).toAppearBefore(screen.getByText("End"));
        });

        it("replaces and removes the center widget", async () => {
            const barRef = createRef<Gtk.ActionBar>();
            const centerRef = createRef<Gtk.Label>();

            function App({ center }: { center: string | null }) {
                return (
                    <GtkActionBar
                        ref={barRef}
                        center={
                            center === null ? null : (
                                <GtkLabel key={center} ref={centerRef}>
                                    {center}
                                </GtkLabel>
                            )
                        }
                    />
                );
            }

            const { rerender } = await render(<App center="First" />);
            const bar = mountedRef(barRef);
            const first = mountedRef(centerRef);
            await rerender(<App center="Second" />);
            const second = mountedRef(centerRef);
            expect(second).not.toBe(first);
            expect(bar.getCenterWidget()).toBe(second);
            expect(first.getParent()).toBeNull();
            await rerender(<App center={null} />);
            expect(bar.getCenterWidget()).toBeNull();
            expect(second.getParent()).toBeNull();
        });
    });

    describe("untyped GtkBuilder children", () => {
        it.each(UNTYPED_CHILD_HOSTS)(
            "places the children of $name beside the widgets of its $typedSlot slot",
            async ({ render: renderHost }) => {
                const siblingRef = createRef<Gtk.Label>();
                const childRef = createRef<Gtk.Button>();
                await render(
                    renderHost(
                        <GtkLabel ref={siblingRef}>Sibling</GtkLabel>,
                        <GtkButton ref={childRef} label="Child" />,
                    ),
                );
                const child = mountedRef(childRef);
                expect(child).toBeRooted();
                expect(child.getParent()).toBe(mountedRef(siblingRef).getParent());
            },
        );

        it.each(UNTYPED_CHILD_HOSTS)(
            "keeps the children of $name in React order as they are inserted, reordered and removed",
            async ({ render: renderHost }) => {
                const buttons = (labels: string[]): ReactNode =>
                    labels.map((label) => <GtkButton key={label} label={label} />);
                const { rerender } = await render(renderHost(null, buttons(["A", "C"])));
                await rerender(renderHost(null, buttons(["A", "B", "C"])));
                expect(screen.getByText("A")).toAppearBefore(screen.getByText("B"));
                expect(screen.getByText("B")).toAppearBefore(screen.getByText("C"));
                await rerender(renderHost(null, buttons(["C", "B", "A"])));
                expect(screen.getByText("C")).toAppearBefore(screen.getByText("B"));
                expect(screen.getByText("B")).toAppearBefore(screen.getByText("A"));
                const removed = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "B" });
                await rerender(renderHost(null, buttons(["C", "A"])));
                expect(removed.getParent()).toBeNull();
                expect(screen.queryByText("B")).toBeNull();
                expect(screen.getByText("C")).toAppearBefore(screen.getByText("A"));
            },
        );

        it("parents a popover child of a header bar to the bar instead of packing it", async () => {
            const headerBarRef = createRef<Gtk.HeaderBar>();
            const popoverRef = createRef<Gtk.Popover>();
            await render(
                <GtkHeaderBar ref={headerBarRef}>
                    <GtkPopover ref={popoverRef} />
                </GtkHeaderBar>,
            );
            expect(mountedRef(popoverRef).getParent()).toBe(mountedRef(headerBarRef));
        });
    });

    describe("AdwToolbarView (top/bottom)", () => {
        it("adds child to top bar via top", async () => {
            const barRef = createRef<Adw.HeaderBar>();
            const { toolbarRef, contentRef } = await renderToolbarWithSingleBar({
                top: <AdwHeaderBar ref={barRef} />,
            });
            const toolbar = mountedRef(toolbarRef);
            expect(toolbar).toContainElement(barRef.current);
            expect(toolbar).toContainElement(contentRef.current);
            expect(toolbar.getContent()).toBe(contentRef.current);
            expect(toolbar.getTopBarHeight()).toBeGreaterThan(0);
        });

        it("adds child to bottom bar via bottom", async () => {
            const barRef = createRef<Adw.HeaderBar>();
            const { toolbarRef, contentRef } = await renderToolbarWithSingleBar({
                bottom: <AdwHeaderBar ref={barRef} />,
            });
            const toolbar = mountedRef(toolbarRef);
            expect(toolbar).toContainElement(barRef.current);
            expect(toolbar).toContainElement(contentRef.current);
            expect(toolbar.getContent()).toBe(contentRef.current);
            expect(toolbar.getBottomBarHeight()).toBeGreaterThan(0);
        });

        it("handles multiple top bars", async () => {
            const toolbarRef = createRef<Adw.ToolbarView>();
            const firstTopRef = createRef<Adw.HeaderBar>();
            const secondTopRef = createRef<Gtk.Label>();
            const contentRef = createRef<Gtk.Label>();

            await render(
                <AdwToolbarView
                    ref={toolbarRef}
                    top={
                        <>
                            <AdwHeaderBar ref={firstTopRef} />
                            <GtkLabel ref={secondTopRef}>Second Top Bar</GtkLabel>
                        </>
                    }
                >
                    <GtkLabel ref={contentRef}>Content</GtkLabel>
                </AdwToolbarView>,
            );

            expect(toolbarRef.current).toContainElement(firstTopRef.current);
            expect(toolbarRef.current).toContainElement(secondTopRef.current);
            expect(toolbarRef.current).toContainElement(contentRef.current);
            expect(firstTopRef.current).toAppearBefore(mountedRef(secondTopRef));
        });

        it("handles dynamic toolbar addition and removal", async () => {
            const toolbarRef = createRef<Adw.ToolbarView>();
            const contentRef = createRef<Gtk.Label>();
            const topRef = createRef<Adw.HeaderBar>();

            function App({ shouldShowTop }: { shouldShowTop: boolean }) {
                return (
                    <AdwToolbarView ref={toolbarRef} top={shouldShowTop ? <AdwHeaderBar ref={topRef} /> : null}>
                        <GtkLabel ref={contentRef}>Content</GtkLabel>
                    </AdwToolbarView>
                );
            }

            const { rerender } = await render(<App shouldShowTop={false} />);
            const toolbar = mountedRef(toolbarRef);
            const content = mountedRef(contentRef);
            expect(topRef.current).toBeNull();
            expect(toolbar.getTopBarHeight()).toBe(0);
            await rerender(<App shouldShowTop={true} />);
            const top = mountedRef(topRef);
            expect(toolbarRef.current).toBe(toolbar);
            expect(toolbar).toContainElement(top);
            await waitFor(() => {
                expect(toolbar.getTopBarHeight()).toBeGreaterThan(0);
            });
            expect(contentRef.current).toBe(content);
            expect(toolbar.getContent()).toBe(content);
            await rerender(<App shouldShowTop={false} />);
            expect(toolbarRef.current).toBe(toolbar);
            expect(topRef.current).toBeNull();
            expect(top.getParent()).toBeNull();
            await waitFor(() => {
                expect(toolbar.getTopBarHeight()).toBe(0);
            });
            expect(contentRef.current).toBe(content);
            expect(toolbar.getContent()).toBe(content);
        });

        it("accepts top and bottom while they hold no bar", async () => {
            const toolbarRef = createRef<Adw.ToolbarView>();
            const topRef = createRef<Adw.HeaderBar>();

            function App({ hasTop }: { hasTop: boolean }) {
                return (
                    <AdwToolbarView ref={toolbarRef} top={hasTop && <AdwHeaderBar ref={topRef} />} bottom={false}>
                        <GtkLabel>Content</GtkLabel>
                    </AdwToolbarView>
                );
            }

            const { rerender } = await render(<App hasTop={false} />);
            expect(mountedRef(toolbarRef).getTopBarHeight()).toBe(0);
            await rerender(<App hasTop />);
            expect(mountedRef(toolbarRef)).toContainElement(topRef.current);
        });

        it("rejects a bar passed under the removed topBar name", async () => {
            await expect(
                render(
                    // @ts-expect-error topBar was renamed to top in 2.0
                    <AdwToolbarView topBar={<AdwHeaderBar />}>
                        <GtkLabel>Content</GtkLabel>
                    </AdwToolbarView>,
                ),
            ).rejects.toThrow("top");
        });
    });

    describe("GtkListBox (placeholder)", () => {
        it("parents the placeholder to the box and releases it when the prop is removed", async () => {
            const listBoxRef = createRef<Gtk.ListBox>();
            const placeholderRef = createRef<Gtk.Label>();

            function App({ shouldShowPlaceholder }: { shouldShowPlaceholder: boolean }) {
                return (
                    <GtkListBox
                        ref={listBoxRef}
                        placeholder={shouldShowPlaceholder ? <GtkLabel ref={placeholderRef}>Empty</GtkLabel> : null}
                    />
                );
            }

            const { rerender } = await render(<App shouldShowPlaceholder />);
            const listBox = mountedRef(listBoxRef);
            const placeholder = mountedRef(placeholderRef);
            expect(placeholder.getParent()).toBe(listBox);
            expect(placeholder).toBeVisible();
            await rerender(<App shouldShowPlaceholder={false} />);
            expect(placeholder.getParent()).toBeNull();
        });

        it("accepts a placeholder that holds no widget", async () => {
            await expect(render(<GtkListBox placeholder={false} />)).resolves.toBeDefined();
        });
    });

    describe("GtkOverlay (overlay)", () => {
        it("accepts an overlay that holds no widget", async () => {
            await expect(
                render(
                    <GtkOverlay overlay={false}>
                        <GtkLabel>Main</GtkLabel>
                    </GtkOverlay>,
                ),
            ).resolves.toBeDefined();
        });
    });
});

describe("placement errors", () => {
    type Props = Record<string, ReactNode>;
    type ShowingCase = {
        name: string;
        props: string[];
        child?: { name: string; element: ReactNode };
        host: (props: Props) => ReactNode;
    };

    const placementError = async (ui: ReactNode): Promise<string> => {
        const error: unknown = await render(ui).then(
            () => null,
            (caught: unknown) => caught,
        );
        expect(error).toBeInstanceOf(Error);

        return String(error);
    };

    it.each([
        {
            prop: "keyCaptureWidget",
            ui: (
                <GtkSearchEntry>
                    <GtkButton label="Go" />
                </GtkSearchEntry>
            ),
        },
        {
            prop: "stack",
            ui: (
                <GtkStackSwitcher>
                    <GtkStack />
                </GtkStackSwitcher>
            ),
        },
    ])("does not offer $prop, which only refers to a widget shown elsewhere", async ({ prop, ui }) => {
        expect(await placementError(ui)).not.toContain(`${prop}=`);
    });

    it.each([
        { name: "GtkLabel", prop: "mnemonicWidget", host: (props: Props) => <GtkLabel label="Name" {...props} /> },
        { name: "GtkWindow", prop: "focusWidget", host: (props: Props) => <GtkWindow title="Focus" {...props} /> },
        { name: "GtkWindow", prop: "defaultWidget", host: (props: Props) => <GtkWindow title="Default" {...props} /> },
        {
            name: "AdwActionRow",
            prop: "activatableWidget",
            host: (props: Props) => (
                <GtkListBox>
                    <AdwActionRow title="Row" {...props} />
                </GtkListBox>
            ),
        },
    ])("does not offer $prop of $name, which only refers to a widget", async ({ prop, host }) => {
        expect(await placementError(host({ misplaced: <GtkButton label="Go" /> }))).not.toContain(`${prop}=`);
    });

    it.each<ShowingCase>([
        { name: "GtkPaned", props: ["startChild", "endChild"], host: (props: Props) => <GtkPaned {...props} /> },
        {
            name: "GtkCenterBox",
            props: ["startWidget", "centerWidget", "endWidget"],
            host: (props: Props) => <GtkCenterBox {...props} />,
        },
        { name: "GtkHeaderBar", props: ["titleWidget"], host: (props: Props) => <GtkHeaderBar {...props} /> },
        { name: "AdwHeaderBar", props: ["titleWidget"], host: (props: Props) => <AdwHeaderBar {...props} /> },
        { name: "GtkFrame", props: ["labelWidget"], host: (props: Props) => <GtkFrame {...props} /> },
        { name: "GtkExpander", props: ["labelWidget"], host: (props: Props) => <GtkExpander {...props} /> },
        {
            name: "AdwBottomSheet",
            props: ["sheet", "bottomBar"],
            host: (props: Props) => <AdwBottomSheet {...props} />,
        },
        { name: "AdwFlap", props: ["content", "flap", "separator"], host: (props: Props) => <AdwFlap {...props} /> },
        {
            name: "AdwMessageDialog",
            props: ["extraChild"],
            host: (props: Props) => <AdwMessageDialog heading="Save?" {...props} />,
        },
        { name: "AdwOverlaySplitView", props: ["sidebar"], host: (props: Props) => <AdwOverlaySplitView {...props} /> },
        {
            name: "AdwNavigationSplitView",
            props: ["sidebar"],
            child: { name: "AdwNavigationPage", element: <AdwNavigationPage title="Feeds" /> },
            host: (props: Props) => <AdwNavigationSplitView {...props} />,
        },
        {
            name: "AdwPreferencesGroup",
            props: ["headerSuffix"],
            host: (props: Props) => <AdwPreferencesGroup title="General" {...props} />,
        },
        {
            name: "AdwPreferencesPage",
            props: ["banner"],
            child: { name: "AdwBanner", element: <AdwBanner title="Offline" /> },
            host: (props: Props) => <AdwPreferencesPage {...props} />,
        },
        { name: "AdwSidebar", props: ["placeholder"], host: (props: Props) => <AdwSidebar {...props} /> },
        {
            name: "AdwViewSwitcherSidebar",
            props: ["placeholder"],
            host: (props: Props) => <AdwViewSwitcherSidebar {...props} />,
        },
        {
            name: "AdwTabBar",
            props: ["startActionWidget", "endActionWidget"],
            host: (props: Props) => <AdwTabBar {...props} />,
        },
        { name: "GtkComboBox", props: ["child"], host: (props: Props) => <GtkComboBox {...props} /> },
        { name: "GtkWindow", props: ["titlebar"], host: (props: Props) => <GtkWindow title="Notes" {...props} /> },
        {
            name: "GtkMenuButton",
            props: ["popover"],
            child: { name: "GtkPopover", element: <GtkPopover /> },
            host: (props: Props) => <GtkMenuButton {...props} />,
        },
        {
            name: "AdwSplitButton",
            props: ["popover"],
            child: { name: "GtkPopover", element: <GtkPopover /> },
            host: (props: Props) => <AdwSplitButton {...props} />,
        },
        {
            name: "GtkPopoverBin",
            props: ["popover"],
            child: { name: "GtkPopover", element: <GtkPopover /> },
            host: (props: Props) => <GtkPopoverBin {...props} />,
        },
        { name: "AdwToast", props: ["customTitle"], host: (props: Props) => <AdwToast title="Saved" {...props} /> },
    ])("names the props of $name that show a widget", async ({ props, child, host }) => {
        const message = await placementError(host({ misplaced: child?.element ?? <GtkLabel label="Misplaced" /> }));

        for (const prop of props) {
            expect(message).toContain(`${prop}={<${child?.name ?? "GtkLabel"} />}`);
        }
    });

    it("names what a slot takes when it is given a child of another type", async () => {
        expect(
            await placementError(
                <GtkListBox>
                    <GtkListBoxRow controllers={<GtkButton label="Eject" />} />
                </GtkListBox>,
            ),
        ).toContain("GtkEventController");
        expect(await placementError(<AdwActionRow title="Row" suffix={<GtkGestureClick />} />)).toContain("GtkWidget");
    });
});

describe("createPortal", () => {
    it("renders window children into the application container", async () => {
        await renderPortalWindow("Portal Window");

        const portalWindow = await screen.findByRole(Gtk.AccessibleRole.WINDOW, {
            name: "Portal Window",
            hidden: true,
        });

        expect(portalWindow).toBeRooted();
    });

    it("renders children into a specific container widget", async () => {
        const box = await renderPortalIntoBox((target) => createPortal(<GtkLabel>In Portal</GtkLabel>, target));
        expect(box).toContainOneByText("In Portal");
    });

    it("keeps a portal child in place when sibling JSX children reorder", async () => {
        const stackRef = createRef<Gtk.Stack>();

        function App({ order }: { order: string[] }) {
            const stack = stackRef.current;

            return (
                <>
                    <GtkStack ref={stackRef}>
                        {order.map((name) => (
                            <GtkLabel key={name} label={name} />
                        ))}
                    </GtkStack>
                    {stack && createPortal(<GtkLabel label="portal" />, stack)}
                </>
            );
        }

        const { rerender } = await render(<App order={["a", "b"]} />);
        await rerender(<App order={["a", "b"]} />);
        expect(stackChildOrder(stackRef.current as Gtk.Stack)).toEqual(["a", "b", "portal"]);
        await rerender(<App order={["b", "a"]} />);
        expect(stackChildOrder(stackRef.current as Gtk.Stack)).toEqual(["b", "portal", "a"]);
    });

    it("retains a window for a stable portal key and remounts for a new key", async () => {
        const { rerender } = await renderPortalWindow("Keyed Window", "first");
        const first = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Keyed Window", hidden: true });
        await rerender(
            <Portal portalKey="first">
                <GtkApplicationWindow title="Updated Window" />
            </Portal>,
        );
        expect(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Updated Window", hidden: true })).toBe(first);
        await rerender(
            <Portal portalKey="second">
                <GtkApplicationWindow title="Replacement Window" />
            </Portal>,
        );
        const replacement = await screen.findByRole(Gtk.AccessibleRole.WINDOW, {
            name: "Replacement Window",
            hidden: true,
        });
        expect(replacement).not.toBe(first);
        expect(replacement).toBeRooted();
        expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Updated Window", hidden: true })).toBeNull();
        expect(screen.getAllByRole(Gtk.AccessibleRole.WINDOW, { hidden: true })).toEqual([replacement]);
    });

    it("unmounts portal children when portal is removed", async () => {
        const { rerender } = await renderApplication(<OptionalPortal shouldShowPortal={true} />);
        expect(await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Portal", hidden: true })).toBeRooted();
        await rerender(<OptionalPortal shouldShowPortal={false} />);

        await waitFor(() => {
            expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Portal", hidden: true })).toBeNull();
        });
    });

    it("updates portal children when props change", async () => {
        const { rerender } = await renderApplication(<TitledPortal title="First" />);
        const window = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "First", hidden: true });
        expect(window).toBeRooted();
        await rerender(<TitledPortal title="Second" />);
        expect(await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Second", hidden: true })).toBe(window);
    });

    it("handles multiple portals to same container", async () => {
        const box = await renderPortalIntoBox((target) => (
            <>
                {createPortal(<GtkLabel>First</GtkLabel>, target)}
                {createPortal(<GtkLabel>Second</GtkLabel>, target)}
            </>
        ));

        const queries = within(box);
        expect(queries.getByText("First")).toAppearBefore(queries.getByText("Second"));
    });

    it("handles portal to nested container", async () => {
        const innerBox = await renderPortalIntoBox(
            (target) => createPortal(<GtkButton label="Nested" />, target),
            (ref) => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkBox ref={ref} orientation={Gtk.Orientation.VERTICAL} />
                </GtkBox>
            ),
        );

        expect(innerBox).toContainOneByRole(Gtk.AccessibleRole.BUTTON, { name: "Nested" });
    });
});
