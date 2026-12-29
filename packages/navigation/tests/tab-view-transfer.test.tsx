import type { ComponentType, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwTabPage, AdwTabView, AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    CommonActions,
    createNavigationContainerRef,
    createStackNavigator,
    createTabViewNavigator,
    type NavigationAction,
    NavigationContainer,
    type NavigationContainerRefWithCurrent,
    type StackScreenProps,
    TabViewActions,
    type TabViewScreenProps,
    TabViewScreenOwner,
    useNavigation,
    useNavigationState,
    usePreventRemove,
} from "@gtkx/navigation";
import { useParentWindow } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import {
    Activity,
    Component,
    createContext,
    createRef,
    StrictMode,
    Suspense,
    use,
    useEffect,
    useInsertionEffect,
    useState,
} from "react";
import { describe, expect, it, vi } from "vitest";
import { clickButton, pageTitles, routeTitle } from "./helpers/tab-view-fixtures.js";

type DocumentParams = { Document: { title: string } };
type DocumentProps = TabViewScreenProps<DocumentParams, "Document">;

type WindowProps = {
    view: Adw.TabView;
    titles?: string[];
    title?: string;
    navigation?: NavigationContainerRefWithCurrent<DocumentParams>;
    replaceLastTab?: boolean;
    listeners?: { beforeRemove: (event: { preventDefault: () => void }) => void };
    component?: ComponentType<DocumentProps>;
    onStateChange?: () => void;
    onUnhandledAction?: (action: NavigationAction) => void;
    getId?: (options: { params: Readonly<DocumentParams["Document"]> }) => string;
};

const Documents = createTabViewNavigator<DocumentParams>();
const Shells = createTabViewNavigator<{ Shell: undefined }>();
const Stack = createStackNavigator<{ Home: undefined }>();
const WindowTitleContext = createContext("none");

const DocumentScreen = ({ route }: DocumentProps): ReactNode => <GtkLabel label={`${route.params.title} content`} />;

const DocumentWindow = ({
    view,
    titles = [],
    title = "Window",
    navigation,
    replaceLastTab,
    listeners,
    component = DocumentScreen,
    onStateChange,
    onUnhandledAction,
    getId,
}: WindowProps): ReactNode => (
    <AdwWindow title={title}>
        <WindowTitleContext value={title}>
            <NavigationContainer
                ref={navigation}
                initialState={
                    titles.length === 0
                        ? undefined
                        : { routes: titles.map((name) => ({ key: name, name: "Document", params: { title: name } })) }
                }
                onStateChange={onStateChange}
                onUnhandledAction={onUnhandledAction}
            >
                <Documents.Navigator view={view} replaceLastTab={replaceLastTab}>
                    <Documents.Screen
                        name="Document"
                        component={component}
                        getId={getId}
                        listeners={listeners}
                        initialParams={{ title: `${title} start` }}
                        options={({ route }) => ({ title: route.params.title, headerShown: false, lazy: false })}
                    />
                </Documents.Navigator>
            </NavigationContainer>
        </WindowTitleContext>
    </AdwWindow>
);

const ShellWindow = ({ view }: { view: Adw.TabView }): ReactNode => (
    <AdwWindow>
        <NavigationContainer initialState={{ routes: [{ name: "Shell" }, { name: "Shell" }] }}>
            <Shells.Navigator view={view}>
                <Shells.Screen name="Shell">{() => <GtkLabel label="shell" />}</Shells.Screen>
            </Shells.Navigator>
        </NavigationContainer>
    </AdwWindow>
);

const createViews = (): [Adw.TabView, Adw.TabView] => [new Adw.TabView(), new Adw.TabView()];

const createRefs = (): [
    NavigationContainerRefWithCurrent<DocumentParams>,
    NavigationContainerRefWithCurrent<DocumentParams>,
] => [createNavigationContainerRef<DocumentParams>(), createNavigationContainerRef<DocumentParams>()];

const routeTitles = (navigation: NavigationContainerRefWithCurrent<DocumentParams>): (string | undefined)[] =>
    navigation.getRootState()?.routes.map(routeTitle) ?? [];

const routeKeys = (navigation: NavigationContainerRefWithCurrent<DocumentParams>): (string | undefined)[] =>
    navigation.getRootState()?.routes.map(({ key }) => key) ?? [];

const pageLabels = (view: Adw.TabView): (string | undefined)[] =>
    Array.from({ length: view.getNPages() }, (_, position) => {
        const content = view.getNthPage(position).getChild().getFirstChild();

        return content instanceof Gtk.Label ? content.getLabel() : undefined;
    });

const openDocument = async (
    navigation: NavigationContainerRefWithCurrent<DocumentParams>,
    title: string,
    key: string,
): Promise<void> => {
    await act(() => {
        navigation.dispatch(TabViewActions.openTab("Document", { title }, { key }));
    });
};

const moveTab = async (
    source: Adw.TabView,
    position: number,
    target: Adw.TabView,
    targetPosition: number,
): Promise<void> => {
    await act(() => {
        source.transferPage(source.getNthPage(position), target, targetPosition);
    });
};

const createTracker = () => {
    const events: string[] = [];

    const Tracked = ({ route }: DocumentProps): ReactNode => {
        const { title } = route.params;

        useEffect(() => {
            events.push(`mount ${title}`);

            return () => {
                events.push(`unmount ${title}`);
            };
        }, [title]);

        return <GtkLabel label={`${title} content`} />;
    };

    return { events, Tracked };
};

class ErrorBoundary extends Component<{ name: string; children: ReactNode }> {
    override state = { hasFailed: false };

    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label={`${this.props.name} failed`} /> : this.props.children;
    }
}

describe.each([
    ["without a screen owner", {}],
    ["under a screen owner", { wrapper: TabViewScreenOwner }],
])("a tab moved to another tab view navigator, %s", (_, options) => {
    it("keeps its screen mounted, there and back", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} />
                <DocumentWindow view={second} titles={["C"]} component={Tracked} />
            </>,
            options,
        );

        events.length = 0;
        await moveTab(first, 1, second, 1);
        await moveTab(second, 1, first, 0);
        expect(events).toEqual([]);
        expect(pageTitles(first)).toEqual(["B", "A"]);
        expect(screen.getByText("B content").getAncestor(Adw.TabView)).toBe(first);
    });

    it("moves its route without asking the screen or its listeners to confirm", async () => {
        const [first, second] = createViews();
        const [firstNavigation, secondNavigation] = createRefs();
        const asked = vi.fn();

        const Guarded = ({ route }: DocumentProps): ReactNode => {
            usePreventRemove(true, asked);

            return <GtkLabel label={`${route.params.title} content`} />;
        };

        const listeners = {
            beforeRemove: (event: { preventDefault: () => void }) => {
                asked();
                event.preventDefault();
            },
        };

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={firstNavigation}
                    titles={["A", "B"]}
                    component={Guarded}
                    listeners={listeners}
                />
                <DocumentWindow view={second} navigation={secondNavigation} titles={["C"]} component={Guarded} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);
        expect(asked).not.toHaveBeenCalled();
        expect(routeTitles(firstNavigation)).toEqual(["B"]);
        expect(routeTitles(secondNavigation)).toEqual(["A", "C"]);
        expect(firstNavigation.getRootState()?.routeNames).toEqual(["Document"]);

        await act(() => {
            second.closePage(second.getNthPage(0));
        });

        expect(asked).toHaveBeenCalledTimes(1);
        expect(pageTitles(second)).toEqual(["A", "C"]);
    });

    it("asks once to close a window whose tabs all left, without asking their screens", async () => {
        const [first, second] = createViews();
        const asked = vi.fn();
        const unhandled: string[] = [];

        const Guarded = (): ReactNode => {
            usePreventRemove(true, asked);

            return null;
        };

        await render(
            <>
                <DocumentWindow
                    view={first}
                    titles={["A", "B"]}
                    component={Guarded}
                    onUnhandledAction={({ type }) => unhandled.push(type)}
                />
                <DocumentWindow view={second} titles={["C"]} component={Guarded} />
            </>,
            options,
        );

        await act(() => {
            first.transferPage(first.getNthPage(0), second, 1);
            first.transferPage(first.getNthPage(0), second, 2);
        });

        expect(unhandled).toEqual(["CLOSE_TAB"]);
        expect(asked).not.toHaveBeenCalled();
        expect(first.getNPages()).toBe(0);
        expect(pageTitles(second)).toEqual(["C", "A", "B"]);
    });

    it("drops the last route that left once another tab opens", async () => {
        const [first, second] = createViews();
        const [navigation] = createRefs();

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={navigation}
                    titles={["A"]}
                    onUnhandledAction={() => undefined}
                />
                <DocumentWindow view={second} titles={["C"]} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);

        await act(() => {
            navigation.dispatch({ type: "OPEN_TAB", payload: { name: "Document", params: { title: "D" } } });
        });

        expect(routeTitles(navigation)).toEqual(["D"]);
        expect(pageTitles(first)).toEqual(["D"]);
        expect(pageTitles(second)).toEqual(["A", "C"]);
    });

    it("brings back the params it got in the window it returns from", async () => {
        const [first, second] = createViews();
        const [firstNavigation, secondNavigation] = createRefs();

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={firstNavigation}
                    titles={["A"]}
                    onUnhandledAction={() => undefined}
                />
                <DocumentWindow view={second} navigation={secondNavigation} titles={["C"]} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);

        await act(() => {
            secondNavigation.dispatch(CommonActions.setParams({ title: "Renamed" }));
        });

        await moveTab(second, 0, first, 0);
        expect(routeTitles(firstNavigation)).toEqual(["Renamed"]);
        expect(pageTitles(first)).toEqual(["Renamed"]);
        expect(pageTitles(second)).toEqual(["C"]);
    });

    it("keeps its screen through a third window", async () => {
        const [first, second] = createViews();
        const third = new Adw.TabView();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} />
                <DocumentWindow view={second} titles={["C"]} component={Tracked} />
                <DocumentWindow view={third} titles={["D"]} component={Tracked} />
            </>,
            options,
        );

        events.length = 0;
        await moveTab(first, 0, second, 0);
        await moveTab(second, 0, third, 0);
        expect(events).toEqual([]);
        expect([first, second, third].map(pageTitles)).toEqual([["B"], ["C"], ["A", "D"]]);
    });

    it("leaves a new tab behind when replaceLastTab is set", async () => {
        const [first, second] = createViews();
        const [navigation] = createRefs();
        const onUnhandledAction = vi.fn();

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={navigation}
                    titles={["A"]}
                    replaceLastTab
                    onUnhandledAction={onUnhandledAction}
                />
                <DocumentWindow view={second} titles={["C"]} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);
        expect(pageTitles(first)).toEqual(["Window start"]);
        expect(routeTitles(navigation)).toEqual(["Window start"]);
        expect(onUnhandledAction).not.toHaveBeenCalled();
    });

    it("gives its screen the contexts and the navigator of the new window", async () => {
        const [first, second] = createViews();

        const Reader = ({ route, navigation }: DocumentProps): ReactNode => {
            const windowTitle = use(WindowTitleContext);
            const parentTitle = useParentWindow()?.getTitle();
            const count = useNavigationState((state) => state.routes.length);

            return (
                <GtkButton
                    label={`${route.params.title} in ${windowTitle}, ${String(parentTitle)}, ${count}`}
                    onClicked={() => {
                        navigation.setParams({ title: "Renamed" });
                    }}
                />
            );
        };

        await render(
            <>
                <DocumentWindow view={first} title="First" titles={["A", "B"]} component={Reader} />
                <DocumentWindow view={second} title="Second" titles={["C", "D"]} component={Reader} />
            </>,
            options,
        );

        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "A in First, First, 2" });
        await moveTab(first, 0, second, 1);
        await clickButton("A in Second, Second, 3");
        expect(pageTitles(second)).toEqual(["C", "Renamed", "D"]);
    });

    it("presents a dialog its screen opens over the new window", async () => {
        const [first, second] = createViews();
        const dialog = createRef<Adw.Dialog>();

        const Asking = (): ReactNode => {
            const [isOpen, setIsOpen] = useState(false);

            return (
                <>
                    <GtkButton label="Ask" onClicked={() => setIsOpen(true)} />
                    {isOpen ? <AdwDialog ref={dialog} title="Question" onClosed={() => setIsOpen(false)} /> : null}
                </>
            );
        };

        await render(
            <>
                <DocumentWindow view={first} title="First" titles={["A"]} component={Asking} />
                <DocumentWindow view={second} title="Second" titles={["C"]} component={Asking} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);
        await clickButton("Ask");
        const root = dialog.current?.getRoot();
        expect(root instanceof Gtk.Window ? root.getTitle() : null).toBe("Second");
    });

    it.each([false, true])(
        "moves its open dialog over the new window, into a window created for it: %s",
        async (isWindowCreated) => {
            const [first, second] = createViews();
            const dialog = createRef<Adw.Dialog>();
            const onClosed = vi.fn();

            const Asking = ({ route }: DocumentProps): ReactNode =>
                route.params.title === "A" ? <AdwDialog ref={dialog} title="Question" onClosed={onClosed} /> : null;

            const windows = (hasSecond: boolean) => (
                <>
                    <DocumentWindow key="first" view={first} title="First" titles={["A", "B"]} component={Asking} />
                    {hasSecond ? <DocumentWindow key="second" view={second} title="Second" component={Asking} /> : null}
                </>
            );

            const { rerender } = await render(windows(!isWindowCreated), { ...options, areAnimationsEnabled: true });

            await waitFor(() => {
                expect(dialog.current?.getMapped()).toBe(true);
            });

            await moveTab(first, 0, second, 0);
            await rerender(windows(true));
            const root = dialog.current?.getRoot();
            expect(root instanceof Gtk.Window ? root.getTitle() : null).toBe("Second");
            expect(onClosed).not.toHaveBeenCalled();
        },
    );

    it("keeps the state of a navigator inside its screen", async () => {
        const Pages = createStackNavigator<{ List: undefined; Detail: undefined }>();
        const [first, second] = createViews();

        const List = ({ navigation }: StackScreenProps<{ List: undefined; Detail: undefined }, "List">): ReactNode => (
            <GtkButton label="Open detail" onClicked={() => navigation.navigate("Detail")} />
        );

        const Nested = (): ReactNode => (
            <Pages.Navigator>
                <Pages.Screen name="List" component={List} />
                <Pages.Screen name="Detail">{() => <GtkLabel label="detail" />}</Pages.Screen>
            </Pages.Navigator>
        );

        const [, navigation] = createRefs();

        await render(
            <>
                <DocumentWindow view={first} titles={["A"]} component={Nested} onUnhandledAction={() => undefined} />
                <DocumentWindow view={second} navigation={navigation} title="Second" component={Nested} />
            </>,
            options,
        );

        await userEvent.click(within(first).getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open detail" }));
        await moveTab(first, 0, second, 0);
        expect(navigation.getRootState()?.routes[0]?.state?.index).toBe(1);
        expect(screen.getByText("detail")).toBeRooted();

        await act(() => {
            navigation.goBack();
        });

        expect(navigation.getRootState()?.routes[0]?.state?.index).toBe(0);
    });

    it("reports to its screen that the tab lost and regained focus", async () => {
        const [first, second] = createViews();
        const events: string[] = [];

        const Listening = ({ route }: DocumentProps): ReactNode => {
            const navigation = useNavigation();

            useEffect(() => {
                const unsubscribe = (["focus", "blur"] as const).map((type) =>
                    navigation.addListener(type, () => {
                        events.push(`${type} ${route.params.title}`);
                    }),
                );

                return () => {
                    for (const remove of unsubscribe) {
                        remove();
                    }
                };
            }, [navigation, route.params.title]);

            return null;
        };

        const windows = (hasSecond: boolean) => (
            <>
                <DocumentWindow key="first" view={first} titles={["A", "B"]} component={Listening} />
                {hasSecond ? <DocumentWindow key="second" view={second} component={Listening} /> : null}
            </>
        );

        const { rerender } = await render(windows(false), options);
        events.length = 0;
        first.transferPage(first.getNthPage(0), second, 0);
        await rerender(windows(true));
        expect(events.filter((event) => event.endsWith("A")).at(-1)).toBe("focus A");
        expect(events.filter((event) => event === "focus A")).toHaveLength(1);
    });

    it("gets a new route key beside a tab that has its key, and goes back with it", async () => {
        const [first, second] = createViews();
        const [firstNavigation, secondNavigation] = createRefs();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={first} navigation={firstNavigation} titles={["A"]} component={Tracked} />
                <DocumentWindow view={second} navigation={secondNavigation} titles={["C"]} component={Tracked} />
            </>,
            options,
        );

        await openDocument(firstNavigation, "First settings", "settings");
        await openDocument(secondNavigation, "Second settings", "settings");
        events.length = 0;
        await moveTab(first, 1, second, 0);
        expect(pageTitles(second)).toEqual(["First settings", "C", "Second settings"]);
        expect(pageLabels(second)).toEqual(["First settings content", "C content", "Second settings content"]);
        expect(routeTitles(secondNavigation)).toEqual(["First settings", "C", "Second settings"]);
        expect(routeKeys(secondNavigation)).toEqual([expect.not.stringMatching(/^settings$/), "C", "settings"]);
        await moveTab(second, 0, first, 1);
        expect(events).toEqual([]);
        expect(pageLabels(first)).toEqual(["A content", "First settings content"]);
        expect(pageLabels(second)).toEqual(["C content", "Second settings content"]);
        expect(routeTitles(firstNavigation)).toEqual(["A", "First settings"]);
        expect(routeTitles(secondNavigation)).toEqual(["C", "Second settings"]);
    });

    it("goes back to a window it was the only tab of from one that has a tab with its key", async () => {
        const [first, second] = createViews();
        const [firstNavigation, secondNavigation] = createRefs();
        const { events, Tracked } = createTracker();
        const ignore = (): undefined => undefined;

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={firstNavigation}
                    titles={["A"]}
                    component={Tracked}
                    onUnhandledAction={ignore}
                />
                <DocumentWindow view={second} navigation={secondNavigation} titles={["C"]} component={Tracked} />
            </>,
            options,
        );

        await openDocument(secondNavigation, "Other A", "A");
        events.length = 0;
        await moveTab(first, 0, second, 0);
        await moveTab(second, 0, first, 0);
        expect(events).toEqual([]);
        expect(routeTitles(firstNavigation)).toEqual(["A"]);
        expect(pageLabels(first)).toEqual(["A content"]);
        expect(pageLabels(second)).toEqual(["C content", "Other A content"]);

        await act(() => {
            second.closePage(second.getNthPage(1));
        });

        expect(events).toEqual(["unmount Other A"]);
    });

    it("keeps apart from a tab with its key in the window created for both", async () => {
        const [first, second] = createViews();
        const third = new Adw.TabView();
        const [firstNavigation, secondNavigation] = createRefs();
        const [thirdNavigation] = createRefs();
        const { events, Tracked } = createTracker();

        const windows = (hasThird: boolean) => (
            <>
                <DocumentWindow view={first} navigation={firstNavigation} titles={["A"]} component={Tracked} />
                <DocumentWindow view={second} navigation={secondNavigation} titles={["C"]} component={Tracked} />
                {hasThird ? <DocumentWindow view={third} navigation={thirdNavigation} component={Tracked} /> : null}
            </>
        );

        const { rerender } = await render(windows(false), options);
        await openDocument(firstNavigation, "First settings", "settings");
        await openDocument(secondNavigation, "Second settings", "settings");
        events.length = 0;
        await moveTab(first, 1, third, 0);
        await moveTab(second, 1, third, 1);
        await rerender(windows(true));
        expect(events).toEqual([]);
        expect(pageTitles(third)).toEqual(["First settings", "Second settings"]);
        expect(pageLabels(third)).toEqual(["First settings content", "Second settings content"]);
        expect(routeTitles(thirdNavigation)).toEqual(["First settings", "Second settings"]);
        expect(new Set(routeKeys(thirdNavigation)).size).toBe(2);
    });

    it("stays beside a tab with the same getId", async () => {
        const [first, second] = createViews();
        const [, navigation] = createRefs();
        const { events, Tracked } = createTracker();
        const getId = (): string => "document";

        await render(
            <>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} getId={getId} />
                <DocumentWindow
                    view={second}
                    navigation={navigation}
                    titles={["C"]}
                    component={Tracked}
                    getId={getId}
                />
            </>,
            options,
        );

        events.length = 0;
        await moveTab(first, 0, second, 0);
        expect(events).toEqual([]);
        expect(pageTitles(second)).toEqual(["A", "C"]);
        expect(pageLabels(second)).toEqual(["A content", "C content"]);
        expect(routeKeys(navigation)).toEqual(["A", "C"]);
    });

    it.each([
        ["its key", TabViewActions.openTab("Document", { title: "New" }, { key: "A" })],
        ["its getId", TabViewActions.openTab("Document", { title: "New" })],
        ["navigate", CommonActions.navigate("Document", { title: "New" })],
    ])("leaves an empty window in which %s opens a new tab", async (_name, action) => {
        const [first, second] = createViews();
        const [navigation] = createRefs();

        await render(
            <>
                <DocumentWindow
                    view={first}
                    navigation={navigation}
                    titles={["A"]}
                    getId={() => "document"}
                    onUnhandledAction={() => undefined}
                />
                <DocumentWindow view={second} titles={["C"]} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);

        await act(() => {
            navigation.dispatch(action);
        });

        expect(pageLabels(first)).toEqual(["New content"]);
        expect(routeTitles(navigation)).toEqual(["New"]);
        expect(pageLabels(second)).toEqual(["A content", "C content"]);
    });

    it("unmounts its screen when the new window closes with it", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();

        const windows = (hasSecond: boolean) => (
            <>
                <DocumentWindow key="first" view={first} titles={["A", "B"]} component={Tracked} />
                {hasSecond ? <DocumentWindow key="second" view={second} titles={["C"]} component={Tracked} /> : null}
            </>
        );

        const { rerender } = await render(windows(true), options);
        await moveTab(first, 0, second, 0);
        events.length = 0;
        await rerender(windows(false));
        expect(events.toSorted()).toEqual(["unmount A", "unmount C"]);
        expect(pageTitles(first)).toEqual(["B"]);
    });

    it("keeps its screen while a Suspense boundary hides the new window", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();
        const { promise, resolve } = Promise.withResolvers<void>();

        const Waiting = (): ReactNode => {
            use(promise);

            return null;
        };

        const windows = (isWaiting: boolean) => (
            <>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} />
                <Suspense>
                    <DocumentWindow view={second} titles={["C"]} component={Tracked} />
                    {isWaiting ? <Waiting /> : null}
                </Suspense>
            </>
        );

        const { rerender } = await render(windows(false), options);
        await moveTab(first, 0, second, 0);
        events.length = 0;
        await rerender(windows(true));
        expect(events).toEqual([]);

        await act(() => {
            resolve();
        });

        expect(events).toEqual([]);
        expect(pageTitles(second)).toEqual(["A", "C"]);
    });

    it("unmounts its screen when it closes in the new window", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} />
                <DocumentWindow view={second} titles={["C"]} component={Tracked} />
            </>,
            options,
        );

        await moveTab(first, 0, second, 0);
        events.length = 0;

        await act(() => {
            second.closePage(second.getNthPage(0));
        });

        expect(events).toEqual(["unmount A"]);
        expect(pageTitles(second)).toEqual(["C"]);
    });

    it("keeps its screen in the window created for it", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();

        const windows = (hasSecond: boolean) => (
            <StrictMode>
                <DocumentWindow key="first" view={first} titles={["A", "B"]} component={Tracked} />
                {hasSecond ? <DocumentWindow key="second" view={second} component={Tracked} /> : null}
            </StrictMode>
        );

        const { rerender } = await render(windows(false), options);
        events.length = 0;
        await moveTab(first, 1, second, 0);
        await rerender(windows(true));
        expect(events).toEqual([]);
        expect(pageTitles(first)).toEqual(["A"]);
        expect(pageTitles(second)).toEqual(["B"]);
    });
});

it("mounts a moved tab's screen again when the window that opened it closes without a screen owner", async () => {
    const [first, second] = createViews();
    const { events, Tracked } = createTracker();

    const windows = (hasFirst: boolean) => (
        <>
            {hasFirst ? <DocumentWindow key="first" view={first} titles={["A", "B"]} component={Tracked} /> : null}
            <DocumentWindow key="second" view={second} titles={["C"]} component={Tracked} />
        </>
    );

    const { rerender } = await render(windows(true));
    await moveTab(first, 0, second, 0);
    events.length = 0;
    await rerender(windows(false));
    expect(events.toSorted()).toEqual(["mount A", "unmount A", "unmount B"]);
    expect(pageTitles(second)).toEqual(["A", "C"]);
    expect(screen.getByText("A content").getAncestor(Adw.TabView)).toBe(second);
});

describe("TabViewScreenOwner", () => {
    it.each([false, true])(
        "keeps a moved tab's screen mounted when the window that opened it closes, as the new one opens: %s",
        async (isSwap) => {
            const [first, second] = createViews();
            const { events, Tracked } = createTracker();

            const windows = (hasFirst: boolean, hasSecond: boolean) => (
                <StrictMode>
                    <TabViewScreenOwner>
                        {hasFirst ? (
                            <DocumentWindow key="first" view={first} titles={["A", "B"]} component={Tracked} />
                        ) : null}
                        {hasSecond ? <DocumentWindow key="second" view={second} component={Tracked} /> : null}
                    </TabViewScreenOwner>
                </StrictMode>
            );

            const { rerender } = await render(windows(true, !isSwap));
            await moveTab(first, 0, second, 0);
            events.length = 0;
            await rerender(windows(false, true));
            expect(events).toEqual(["unmount B"]);
            expect(screen.getByText("A content").getAncestor(Adw.TabView)).toBe(second);
        },
    );

    it("gives a screen that never moved the contexts around its window as they change", async () => {
        const view = new Adw.TabView();

        const Reader = (): ReactNode => {
            const count = useNavigationState((state) => state.routes.length);

            return (
                <GtkLabel label={`${use(WindowTitleContext)}, ${String(useParentWindow()?.getTitle())}, ${count}`} />
            );
        };

        const windows = (title: string) => (
            <TabViewScreenOwner>
                <DocumentWindow view={view} title={title} titles={["A"]} component={Reader} />
            </TabViewScreenOwner>
        );

        const { rerender } = await render(windows("Before"));
        expect(screen.getByText("Before, Before, 1")).toBeRooted();
        await rerender(windows("After"));
        expect(screen.getByText(/^After, .*, 1$/)).toBeRooted();
    });

    it("keeps the screens of windows whose tabs have the same route keys apart", async () => {
        const [first, second] = createViews();
        const { events, Tracked } = createTracker();

        const windows = (hasFirst: boolean) => (
            <TabViewScreenOwner>
                {hasFirst ? <DocumentWindow key="first" view={first} titles={["A"]} component={Tracked} /> : null}
                <DocumentWindow key="second" view={second} titles={["A"]} component={Tracked} />
            </TabViewScreenOwner>
        );

        const { rerender } = await render(windows(true));
        events.length = 0;
        await rerender(windows(false));
        expect(events).toEqual(["unmount A"]);
        expect(within(second).getByText("A content")).toBeRooted();
    });

    it("keeps the screens of a window that an Activity hides, and unmounts them when it closes hidden", async () => {
        const [first, second] = createViews();
        const events: string[] = [];

        const Tracked = ({ route }: DocumentProps): ReactNode => {
            const { title } = route.params;
            useInsertionEffect(() => () => void events.push(`remove ${title}`), [title]);

            useEffect(() => {
                events.push(`connect ${title}`);

                return () => void events.push(`disconnect ${title}`);
            }, [title]);

            return <GtkLabel label={`${title} content`} />;
        };

        const windows = (mode: "visible" | "hidden", hasSecond = true) => (
            <TabViewScreenOwner>
                <DocumentWindow view={first} titles={["A", "B"]} component={Tracked} />
                <Activity mode={mode}>
                    {hasSecond ? <DocumentWindow view={second} titles={["C"]} component={Tracked} /> : null}
                </Activity>
            </TabViewScreenOwner>
        );

        const { rerender } = await render(windows("visible"));
        await moveTab(first, 0, second, 0);
        events.length = 0;
        await rerender(windows("hidden"));
        expect(events.splice(0).toSorted()).toEqual(["disconnect A", "disconnect C"]);
        await rerender(windows("visible"));
        expect(events.splice(0).toSorted()).toEqual(["connect A", "connect C"]);
        expect(screen.getByText("A content").getMapped()).toBe(true);
        await rerender(windows("hidden"));
        events.length = 0;
        await rerender(windows("hidden", false));
        expect(events.toSorted()).toEqual(["remove A", "remove C"]);
    });

    it("leaves the errors of a screen to screenLayout, then to the boundary around the owner", async () => {
        const [first, second] = createViews();

        const Failing = (): ReactNode => {
            throw new Error("screen");
        };

        const Window = ({ view, hasLayout }: { view: Adw.TabView; hasLayout: boolean }): ReactNode => (
            <ErrorBoundary name="window">
                <AdwWindow>
                    <NavigationContainer>
                        <Shells.Navigator
                            view={view}
                            screenLayout={({ children }) =>
                                hasLayout ? <ErrorBoundary name="layout">{children}</ErrorBoundary> : <>{children}</>
                            }
                        >
                            <Shells.Screen name="Shell" component={Failing} />
                        </Shells.Navigator>
                    </NavigationContainer>
                </AdwWindow>
            </ErrorBoundary>
        );

        const windows = (hasSecond: boolean) => (
            <ErrorBoundary name="app">
                <TabViewScreenOwner>
                    <Window view={first} hasLayout />
                    {hasSecond ? <Window view={second} hasLayout={false} /> : null}
                </TabViewScreenOwner>
            </ErrorBoundary>
        );

        const { rerender } = await render(windows(false), { onCaughtError: () => undefined });
        expect(within(first).getByText("layout failed")).toBeRooted();
        await rerender(windows(true));
        expect(screen.getByText("app failed")).toBeRooted();
        expect(screen.queryByText("window failed")).toBeNull();
    });

    it("leaves the suspension of a screen to screenLayout, which keeps the rest of the window shown", async () => {
        const view = new Adw.TabView();
        const { promise, resolve } = Promise.withResolvers<string>();
        const Loading = (): ReactNode => <GtkLabel label={use(promise)} />;

        await render(
            <TabViewScreenOwner>
                <AdwWindow>
                    <GtkBox>
                        <GtkLabel label="sidebar" />
                        <NavigationContainer>
                            <Shells.Navigator
                                view={view}
                                screenLayout={({ children }) => (
                                    <Suspense fallback={<GtkLabel label="loading" />}>{children}</Suspense>
                                )}
                            >
                                <Shells.Screen name="Shell" component={Loading} />
                            </Shells.Navigator>
                        </NavigationContainer>
                    </GtkBox>
                </AdwWindow>
            </TabViewScreenOwner>,
        );

        expect(within(view).getByText("loading")).toBeRooted();
        expect(screen.getByText("sidebar").getMapped()).toBe(true);

        await act(() => {
            resolve("loaded");
        });

        expect(within(view).getByText("loaded")).toBeRooted();
    });

    it.each([
        ["moved out of its windows, when it unmounts", false],
        ["moved into its windows, when the window that opened it closes", true],
    ])("still shows a tab that %s", async (_, isMovedIn) => {
        const [owned, other] = createViews();
        const [source, target] = isMovedIn ? [other, owned] : [owned, other];
        const [ownedTitles, otherTitles] = isMovedIn ? [["C"], ["A", "B"]] : [["A", "B"], ["C"]];

        const windows = (hasOwned: boolean, hasOther: boolean) => (
            <>
                {hasOwned ? (
                    <TabViewScreenOwner key="owned">
                        <DocumentWindow view={owned} titles={ownedTitles} />
                    </TabViewScreenOwner>
                ) : null}
                {hasOther ? <DocumentWindow key="other" view={other} titles={otherTitles} /> : null}
            </>
        );

        const { rerender } = await render(windows(true, true));
        await moveTab(source, 0, target, 0);
        await rerender(windows(isMovedIn, !isMovedIn));
        expect(within(target).getByText("A content")).toBeRooted();
        expect(pageTitles(target)).toEqual(["A", "C"]);
    });
});

describe("a tab dropped where nothing renders it", () => {
    it("goes back to its view from a navigator without its screen", async () => {
        const [documents, shells] = createViews();
        const [navigation] = createRefs();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={documents} navigation={navigation} titles={["A", "B", "C"]} component={Tracked} />
                <ShellWindow view={shells} />
            </>,
        );

        const selected = shells.getSelectedPage();
        events.length = 0;
        await moveTab(documents, 1, shells, 1);
        expect(pageTitles(documents)).toEqual(["A", "B", "C"]);
        expect(routeTitles(navigation)).toEqual(["A", "B", "C"]);
        expect(events).toEqual([]);
        expect(shells.getNPages()).toBe(2);
        expect(shells.getSelectedPage()).toBe(selected);
    });

    it("goes back to its view from an AdwTabView element", async () => {
        const documents = new Adw.TabView();
        const target = createRef<Adw.TabView>();
        const { events, Tracked } = createTracker();

        await render(
            <>
                <DocumentWindow view={documents} titles={["A", "B"]} component={Tracked} />
                <AdwTabView ref={target}>
                    <AdwTabPage title="Rendered">
                        <GtkLabel label="rendered" />
                    </AdwTabPage>
                </AdwTabView>
            </>,
        );

        events.length = 0;

        await act(() => {
            if (target.current !== null) {
                documents.transferPage(documents.getNthPage(0), target.current, 1);
            }
        });

        expect(pageTitles(documents)).toEqual(["A", "B"]);
        expect(target.current?.getNPages()).toBe(1);
        expect(events).toEqual([]);
    });

    it("goes back to its AdwTabView element from a navigator", async () => {
        const documents = new Adw.TabView();
        const source = createRef<Adw.TabView>();

        await render(
            <GtkBox>
                <AdwTabView ref={source}>
                    {["One", "Two", "Three"].map((title) => (
                        <AdwTabPage key={title} title={title}>
                            <GtkLabel label={title} />
                        </AdwTabPage>
                    ))}
                </AdwTabView>
                <DocumentWindow view={documents} titles={["A"]} />
            </GtkBox>,
        );

        await act(() => {
            source.current?.transferPage(source.current.getNthPage(1), documents, 1);
        });

        expect(source.current === null ? [] : pageTitles(source.current)).toEqual(["One", "Two", "Three"]);
        expect(pageTitles(documents)).toEqual(["A"]);
    });
});

it("reports the tabs its view already holds to the parent navigator and the container", async () => {
    const [first, second] = createViews();
    const counts: (number | undefined)[] = [];
    const onStateChange = vi.fn();

    const Home = (): ReactNode => {
        counts.push(useNavigationState((state) => state.routes[0]?.state?.routes.length));

        return (
            <Documents.Navigator view={second}>
                <Documents.Screen name="Document" component={DocumentScreen} />
            </Documents.Navigator>
        );
    };

    const windows = (hasSecond: boolean) => (
        <>
            <DocumentWindow view={first} titles={["A", "B"]} />
            {hasSecond ? (
                <NavigationContainer onStateChange={onStateChange}>
                    <Stack.Navigator>
                        <Stack.Screen name="Home" component={Home} />
                    </Stack.Navigator>
                </NavigationContainer>
            ) : null}
        </>
    );

    const { rerender } = await render(windows(false));
    await moveTab(first, 1, second, 0);
    await rerender(windows(true));
    expect(counts.at(-1)).toBe(1);
    expect(onStateChange).toHaveBeenCalledTimes(1);
});
