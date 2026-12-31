import type {
    NavigationContainerRefWithCurrent,
    NavigatorScreenParams,
    StackNavigationOptions,
    StackScreenProps,
} from "@gtkx/navigation";
import type { RenderResult } from "@gtkx/testing";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createStackNavigator,
    createTabNavigator,
    NavigationContainer,
    StackActions,
} from "@gtkx/navigation";
import { act, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { useEffect, useState } from "react";
import { describe, expect, it } from "vitest";
import {
    buildStack,
    clickButton,
    createEventLog,
    createPreventLog,
    createStateLog,
    expectHidden,
    expectRouteNames,
    expectVisible,
    getRouteNames,
    pressKeys,
    type RootParams,
} from "./helpers/stack-fixtures.js";
import { getAncestor } from "./helpers/widget-ancestors.js";

type NoteParams = { List: undefined; Note: undefined };
type CardParams = { Board: undefined; Card: { id: string }; Settings: undefined };
type AreaParams = { Notes: NavigatorScreenParams<NoteParams> | undefined; Trash: undefined };

const MODAL = { presentation: "modal" } as const;
const Notes = createStackNavigator<NoteParams>();
const Cards = createStackNavigator<CardParams>();
const Areas = createTabNavigator<AreaParams>();

const List = ({ navigation }: StackScreenProps<NoteParams, "List">): ReactNode => {
    useEffect(() => {
        navigation.navigate("Note");
    }, [navigation]);

    return <GtkLabel label="List Content" />;
};

const GuardedNote = ({ navigation }: StackScreenProps<NoteParams, "Note">): ReactNode => {
    useEffect(
        () =>
            navigation.addListener("beforeRemove", (event) => {
                event.preventDefault();
            }),
        [navigation],
    );

    return <GtkEntry placeholderText="Note text" />;
};

const NotesArea = (): ReactNode => (
    <Notes.Navigator>
        <Notes.Screen name="List">{() => <GtkLabel label="List Content" />}</Notes.Screen>
        <Notes.Screen name="Note" options={MODAL}>
            {() => <GtkEntry placeholderText="Note text" />}
        </Notes.Screen>
    </Notes.Navigator>
);

const buildCards = (ref: NavigationContainerRefWithCurrent<CardParams>): ReactNode => (
    <NavigationContainer ref={ref}>
        <Cards.Navigator>
            <Cards.Screen name="Board">{() => <GtkLabel label="Board Content" />}</Cards.Screen>
            <Cards.Screen name="Card" options={MODAL} getId={({ params }) => params.id}>
                {({ route }) => <GtkLabel label={`Card ${route.params.id}`} />}
            </Cards.Screen>
            <Cards.Screen name="Settings" options={MODAL}>
                {() => <GtkLabel label="Settings Content" />}
            </Cards.Screen>
        </Cards.Navigator>
    </NavigationContainer>
);

const getVisibleDialog = (): Adw.Dialog | null =>
    screen.getByRole(Gtk.AccessibleRole.WINDOW, { as: Adw.Window }).getVisibleDialog();

const inWindow = (children: ReactNode): ReactNode => (
    <AdwWindow defaultWidth={800} defaultHeight={600}>
        {children}
    </AdwWindow>
);

const Growing = (): ReactNode => {
    const [isGrown, setIsGrown] = useState(false);

    return (
        <GtkScrolledWindow propagateNaturalHeight>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton
                    label="Add row"
                    onClicked={() => {
                        setIsGrown(true);
                    }}
                />
                {isGrown ? <GtkBox heightRequest={150} /> : null}
            </GtkBox>
        </GtkScrolledWindow>
    );
};

const renderSizedDialog = async (options: StackNavigationOptions, width = 800): Promise<Gtk.Widget> => {
    await render(
        <AdwWindow defaultWidth={width} defaultHeight={600}>
            <NavigationContainer initialState={{ routes: [{ name: "List" }, { name: "Note" }] }}>
                <Notes.Navigator>
                    <Notes.Screen name="List">{() => <GtkLabel label="List Content" />}</Notes.Screen>
                    <Notes.Screen name="Note" component={Growing} options={{ ...MODAL, ...options }} />
                </Notes.Navigator>
            </NavigationContainer>
        </AdwWindow>,
    );

    const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Add row" });
    const content = getAncestor(button, Adw.ToolbarView);

    await waitFor(() => {
        expect(content.getHeight()).toBeGreaterThan(0);
    });

    return content;
};

const renderModalStack = (options: Parameters<typeof buildStack>[0]): Promise<RenderResult> =>
    render(inWindow(buildStack(options)));

const Prepared = ({ onPrepare }: { onPrepare: () => void }): ReactNode => {
    useState(onPrepare);

    return <GtkLabel label="Prepared Content" />;
};

const findDialog = async (text: string): Promise<Adw.Dialog> => getAncestor(await screen.findByText(text), Adw.Dialog);

const queryCloseButton = (dialog: Adw.Dialog): Gtk.Widget | null =>
    within(dialog).queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Close" });

const clickInDialog = async (text: string, name: string): Promise<void> => {
    await userEvent.click(within(await findDialog(text)).getByRole(Gtk.AccessibleRole.BUTTON, { name }));
};

const expectClosed = (text: string): Promise<void> =>
    waitFor(() => {
        expectHidden(text);
    });

describe("stack - modal screens", () => {
    it("pops the screen with Escape in a window that is not an Adwaita one", async () => {
        const stateLog = createStateLog();
        await render(buildStack({ details: MODAL, container: { onStateChange: stateLog.record } }));
        await clickButton("Go to details");
        await pressKeys("Details 1", "{Escape}");
        await expectClosed("Details 1");
        expectRouteNames(stateLog, ["Home"]);
    });

    it("presents a modal screen in a dialog over the page beneath it", async () => {
        const stateLog = createStateLog();
        await renderModalStack({ details: MODAL, container: { onStateChange: stateLog.record } });
        const home = screen.getByText("Home Content");
        await clickButton("Go to details");
        const dialog = await findDialog("Details 1");
        expect(dialog.getTitle()).toBe("Details Page");
        expect(dialog.getCanClose()).toBe(true);
        expect(within(dialog).getByText("Details Page")).toBeVisible();
        expect(home.getMapped()).toBe(true);
        expectRouteNames(stateLog, ["Home", "Details"]);
    });

    it("pops the screen with Escape", async () => {
        const stateLog = createStateLog();
        await renderModalStack({ details: MODAL, container: { onStateChange: stateLog.record } });
        await clickButton("Go to details");
        await pressKeys("Details 1", "{Escape}");
        await expectClosed("Details 1");
        expectRouteNames(stateLog, ["Home"]);
    });

    it("pops the screen with the dialog's close button", async () => {
        const stateLog = createStateLog();
        await renderModalStack({ details: MODAL, container: { onStateChange: stateLog.record } });
        await clickButton("Go to details");
        await clickInDialog("Details 1", "Close");
        await expectClosed("Details 1");
        expectRouteNames(stateLog, ["Home"]);
    });

    it("closes the dialog when the screen goes back", async () => {
        await renderModalStack({ details: MODAL });
        await clickButton("Go to details");
        await clickInDialog("Details 1", "Go back");
        await expectClosed("Details 1");
        expectVisible("Home Content");
        await clickButton("Go to details");
        await findDialog("Details 1");
    });

    it("keeps the dialog open while usePreventRemove guards it", async () => {
        const stateLog = createStateLog();
        const preventLog = createPreventLog();

        await renderModalStack({
            compose: MODAL,
            container: { onStateChange: stateLog.record },
            callbacks: { onPrevent: preventLog.record },
        });

        await clickButton("Go to compose");
        await pressKeys("Compose Content", "{Escape}");

        await waitFor(() => {
            expect(preventLog.actions.map(({ type }) => type)).toEqual(["POP"]);
        });

        expect((await findDialog("Compose Content")).getMapped()).toBe(true);
        expectRouteNames(stateLog, ["Home", "Compose"]);
        await clickButton("Discard");
        await expectClosed("Compose Content");
        expectRouteNames(stateLog, ["Home"]);
    });

    it("opens the dialog again when a beforeRemove listener keeps the screen", async () => {
        await render(
            inWindow(
                <NavigationContainer>
                    <Notes.Navigator>
                        <Notes.Screen name="List" component={List} />
                        <Notes.Screen name="Note" component={GuardedNote} options={MODAL} />
                    </Notes.Navigator>
                </NavigationContainer>,
            ),
        );

        const entry = await screen.findByPlaceholderText("Note text");
        await userEvent.keyboard(entry, "{Escape}");

        await waitFor(() => {
            expect(screen.getByPlaceholderText("Note text")).not.toBe(entry);
        });

        expect(screen.getByPlaceholderText("Note text")).toBeVisible();
    });

    it("cannot be closed by the user with canPop false", async () => {
        const stateLog = createStateLog();
        await renderModalStack({ details: { ...MODAL, canPop: false }, container: { onStateChange: stateLog.record } });
        await clickButton("Go to details");
        await pressKeys("Details 1", "{Escape}");
        expect(queryCloseButton(await findDialog("Details 1"))).toBeNull();
        expectRouteNames(stateLog, ["Home", "Details"]);
    });

    it("leaves Escape to the app with popOnEscape false", async () => {
        const stateLog = createStateLog();

        await renderModalStack({
            details: MODAL,
            navigator: { popOnEscape: false },
            container: { onStateChange: stateLog.record },
        });

        await clickButton("Go to details");
        await pressKeys("Details 1", "{Escape}");
        await findDialog("Details 1");
        expectRouteNames(stateLog, ["Home", "Details"]);
        await clickInDialog("Details 1", "Close");
        await expectClosed("Details 1");
    });

    it("presents the screens above a modal one as dialogs too", async () => {
        const stateLog = createStateLog();
        await renderModalStack({ details: MODAL, container: { onStateChange: stateLog.record } });
        await clickButton("Go to details");
        await clickButton("Push settings");
        await clickInDialog("Settings Content", "Go back");
        await expectClosed("Settings Content");
        await clickButton("Push settings");
        await findDialog("Settings Content");
        expectRouteNames(stateLog, ["Home", "Details", "Settings"]);
    });

    it("closes every dialog when the stack pops to the top", async () => {
        const ref = createNavigationContainerRef<RootParams>();
        await renderModalStack({ details: MODAL, container: { ref } });

        await act(() => {
            ref.navigate("Details", { id: "1" });
        });

        await act(() => {
            ref.navigate("Settings");
        });

        await findDialog("Settings Content");

        await act(() => {
            ref.dispatch(StackActions.popToTop());
        });

        await waitFor(() => {
            expectHidden("Settings Content");
            expectHidden("Details 1");
        });

        expectVisible("Home Content");
    });

    it("restores a page and the dialogs over it from the initial state", async () => {
        const ref = createNavigationContainerRef<RootParams>();

        await renderModalStack({
            compose: MODAL,
            container: {
                ref,
                initialState: {
                    index: 2,
                    routes: [{ name: "Home" }, { name: "Details", params: { id: "3" } }, { name: "Compose" }],
                },
            },
        });

        await findDialog("Compose Content");
        expect(getRouteNames(ref.getRootState())).toEqual(["Home", "Details", "Compose"]);
        expect(screen.getByText("Details 3").getMapped()).toBe(true);
    });

    it("keeps a dialog when the pages beneath it change", async () => {
        const ref = createNavigationContainerRef<RootParams>();
        await renderModalStack({ settings: MODAL, container: { ref } });

        await act(() => {
            ref.navigate("Details", { id: "1" });
        });

        await act(() => {
            ref.reset({ index: 1, routes: [{ name: "Home" }, { name: "Settings" }] });
        });

        await findDialog("Settings Content");
        await expectClosed("Details 1");
        expect(getRouteNames(ref.getRootState())).toEqual(["Home", "Settings"]);
    });

    it("renders a preloaded modal screen ahead and presents it once it is opened", async () => {
        const ref = createNavigationContainerRef<NoteParams>();
        const prepared: string[] = [];

        await render(
            inWindow(
                <NavigationContainer ref={ref}>
                    <Notes.Navigator>
                        <Notes.Screen name="List">{() => <GtkLabel label="List Content" />}</Notes.Screen>
                        <Notes.Screen name="Note" options={MODAL}>
                            {() => (
                                <Prepared
                                    onPrepare={() => {
                                        prepared.push("Note");
                                    }}
                                />
                            )}
                        </Notes.Screen>
                    </Notes.Navigator>
                </NavigationContainer>,
            ),
        );

        await act(() => {
            ref.preload("Note");
        });

        expect(prepared).toEqual(["Note"]);
        expectHidden("Prepared Content");

        await act(() => {
            ref.navigate("Note");
        });

        expect((await findDialog("Prepared Content")).getMapped()).toBe(true);
        expect(prepared).toEqual(["Note"]);
    });

    it("presents the dialog of a tab loaded in the background once the tab is focused", async () => {
        const ref = createNavigationContainerRef<AreaParams>();

        await render(
            inWindow(
                <NavigationContainer ref={ref}>
                    <Areas.Navigator initialRouteName="Trash">
                        <Areas.Screen name="Notes" component={NotesArea} />
                        <Areas.Screen name="Trash">{() => <GtkLabel label="Trash Content" />}</Areas.Screen>
                    </Areas.Navigator>
                </NavigationContainer>,
            ),
        );

        await act(() => {
            ref.preload("Notes", { screen: "Note", initial: false });
        });

        expect(getVisibleDialog()).toBeNull();

        await act(() => {
            ref.navigate("Notes");
        });

        await screen.findByPlaceholderText("Note text");
        expect(getVisibleDialog()).not.toBeNull();
        expect(ref.getCurrentRoute()?.name).toBe("Note");
    });

    it("raises the dialog of a screen that navigate brings back to the top", async () => {
        const ref = createNavigationContainerRef<CardParams>();
        await render(inWindow(buildCards(ref)));

        for (const id of ["1", "2", "1"]) {
            await act(() => {
                ref.navigate("Card", { id });
            });
        }

        expect(getVisibleDialog()).toBe(await findDialog("Card 1"));
        expect(ref.getCurrentRoute()?.params).toEqual({ id: "1" });
    });

    it("keeps the focused dialog on top when a modal screen is inserted beneath it", async () => {
        const ref = createNavigationContainerRef<CardParams>();
        await render(inWindow(buildCards(ref)));

        await act(() => {
            ref.navigate("Settings");
        });

        const settings = await findDialog("Settings Content");

        await act(() => {
            const routes = ref.getRootState()?.routes ?? [];
            const { key } = routes[1] ?? {};

            ref.reset({
                index: 2,
                routes: [{ name: "Board" }, { name: "Card", params: { id: "1" } }, { key, name: "Settings" }],
            });
        });

        await screen.findByText("Card 1");
        expect(getVisibleDialog()).toBe(settings);
    });

    it("leaves Escape to the app in a screen without anything to focus", async () => {
        const ref = createNavigationContainerRef<NoteParams>();

        await render(
            inWindow(
                <NavigationContainer ref={ref}>
                    <Notes.Navigator popOnEscape={false}>
                        <Notes.Screen name="List">{() => <GtkLabel label="List Content" />}</Notes.Screen>
                        <Notes.Screen name="Note" options={{ ...MODAL, headerShown: false }}>
                            {() => <GtkLabel label="Read only" />}
                        </Notes.Screen>
                    </Notes.Navigator>
                </NavigationContainer>,
            ),
        );

        await act(() => {
            ref.navigate("Note");
        });

        await findDialog("Read only");
        await userEvent.keyboard("{Escape}");
        expect(ref.getCurrentRoute()?.name).toBe("Note");
        expect(getVisibleDialog()).not.toBeNull();
    });

    it("opens the dialog at contentWidth and contentHeight", async () => {
        const content = await renderSizedDialog({ contentWidth: 560, contentHeight: 400 });
        expect(content.getWidth()).toBe(560);
        expect(content.getHeight()).toBe(400);
    });

    it("fits a dialog with a contentWidth into a narrower window", async () => {
        const content = await renderSizedDialog({ contentWidth: 560, contentHeight: 400 }, 360);
        expect(content.getWidth()).toBeLessThanOrEqual(360);
    });

    it("resizes the dialog with its content with followsContentSize", async () => {
        const content = await renderSizedDialog({ followsContentSize: true });
        const height = content.getHeight();
        await clickButton("Add row");

        await waitFor(() => {
            expect(content.getHeight()).toBeGreaterThan(height);
        });
    });

    it("emits the transition events when the dialog opens and closes", async () => {
        const eventLog = createEventLog();
        await renderModalStack({ details: MODAL, callbacks: { onEvent: eventLog.record } });
        await clickButton("Go to details");
        await pressKeys("Details 1", "{Escape}");
        await expectClosed("Details 1");

        expect(eventLog.events.filter(({ route }) => route === "Details")).toEqual([
            { type: "transitionStart", route: "Details", isClosing: false },
            { type: "transitionEnd", route: "Details", isClosing: false },
            { type: "focus", route: "Details", isClosing: undefined },
            { type: "transitionStart", route: "Details", isClosing: true },
            { type: "transitionEnd", route: "Details", isClosing: true },
        ]);
    });
});
