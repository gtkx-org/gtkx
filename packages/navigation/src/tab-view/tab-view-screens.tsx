import type { Context, ReactNode } from "react";
import { createPortal, useSignal } from "@gtkx/react";
import { FiberProvider, useContextMap } from "its-fine";
import {
    Activity,
    createContext,
    use,
    useEffect,
    useEffectEvent,
    useInsertionEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import type { PageRecord, PageStore, ScreenStore, TabScene } from "./page-registry.js";
import { createScreenStore, dropScreens, keepScreens, releaseScreens, setOutlet, showScene } from "./page-registry.js";

/** The scene of a tab before the contexts around its navigator are known. */
type NavigatorScene = Omit<TabScene, "contexts">;

type TabSceneProps = {
    scene: TabScene;
};

type HeldTabProps = {
    record: PageRecord;
    scene: TabScene;
};

type TabScreenProps = {
    record: PageRecord;
    /** The scene as the navigator that keeps the screen mounted renders it, while the tab belongs to that navigator. */
    ownScene?: TabScene;
};

type TabScreensProps = {
    store: PageStore;
    /** The scenes of the tabs the navigator renders. */
    scenes: ReadonlyMap<PageRecord, NavigatorScene>;
};

/** Props of {@link TabViewScreenOwner}. */
type TabViewScreenOwnerProps = {
    /** The windows whose tab view navigators hand their screens to the owner. */
    children: ReactNode;
};

const ScreenOwnerContext = createContext<ScreenStore | null>(null);

/** Returns the store of the nearest {@link TabViewScreenOwner}, or `null` outside one. */
const useScreenOwner = (): ScreenStore | null => use(ScreenOwnerContext);

/** Renders a screen inside the contexts around the navigator that holds its tab. */
const TabSceneContent = ({ scene }: TabSceneProps): ReactNode => {
    const { holder } = scene;
    const lastHolder = useRef(holder);

    const handleHolderChange = useEffectEvent(() => {
        if (lastHolder.current !== holder) {
            lastHolder.current = holder;
            scene.emitFocus();
        }
    });

    useEffect(() => {
        handleHolderChange();
    }, [holder]);

    return [...scene.contexts].reduce<ReactNode>(
        (children, [ScreenContext, value]) => <ScreenContext value={value}>{children}</ScreenContext>,
        scene.content,
    );
};

/** Keeps the screen of a tab mounted, whichever navigator holds the tab. */
const TabScreen = ({ record, ownScene }: TabScreenProps): ReactNode => {
    const [movedScene, show] = useState<TabScene | undefined>(undefined);
    const scene = ownScene ?? (record.holder === record.home ? undefined : movedScene);

    useLayoutEffect(() => {
        setOutlet(record, show);
    }, [record]);

    return scene === undefined ? null : (
        <Activity mode={scene === ownScene || record.holder.isMounted() ? "visible" : "hidden"}>
            <TabSceneContent scene={scene} />
        </Activity>
    );
};

/**
 * Ties a tab to the navigator it belongs to: hands the screen over to what keeps it mounted, if that is not this
 * navigator, and has the navigators the tab moved out of drop its route once the screen no longer depends on them.
 */
const HeldTab = ({ record, scene }: HeldTabProps): ReactNode => {
    const { holder } = scene;
    const contexts = new Map<Context<unknown>, unknown>();

    for (const context of record.contexts ?? scene.contexts.keys()) {
        contexts.set(context, use(context));
    }

    useLayoutEffect(() => {
        if (record.holder !== holder) {
            return;
        }

        showScene(record, { ...scene, contexts });

        for (const store of record.leaving) {
            record.leaving.delete(store);
            store.refresh();
            store.dropLeftTabs?.();
        }
    });

    useSignal(record.host, "notify::root", holder.refresh);

    return null;
};

/**
 * Keeps the screens of the navigator's tabs mounted while it is. An `Activity` that hides the navigator cleans up its
 * other effects too, so only the insertion effect tells that React removes it.
 */
const useKeptScreens = (store: PageStore): void => {
    useInsertionEffect(
        () => () => {
            queueMicrotask(() => {
                dropScreens(store);
            });
        },
        [store],
    );

    useEffect(() => keepScreens(store), [store]);
};

const NavigatorScreens = ({ store, scenes }: TabScreensProps): ReactNode => {
    const contexts = new Map(useContextMap());
    const heldScenes = new Map(
        [...scenes].map(([record, scene]): [PageRecord, TabScene] => [record, { ...scene, contexts }]),
    );

    return (
        <>
            {[...heldScenes].map(([record, scene]) => (
                <HeldTab key={record.screenKey} record={record} scene={scene} />
            ))}
            {store
                .getScreens()
                .map((record) =>
                    createPortal(
                        <TabScreen record={record} ownScene={heldScenes.get(record)} />,
                        record.host,
                        record.screenKey,
                    ),
                )}
        </>
    );
};

/** Renders the screens a navigator keeps mounted, and hands over those of its tabs that another place does. */
const TabScreens = (props: TabScreensProps): ReactNode => (
    <FiberProvider>
        <NavigatorScreens {...props} />
    </FiberProvider>
);

/**
 * Keeps the screens of the tab view navigators below it mounted. Render it once, above the windows of the app: the
 * screen of a tab that moves to another window then stays mounted after the window that opened the tab closes.
 *
 * A screen reads the contexts around the navigator that holds its tab, except for a context that was not around the
 * navigator that opened it. Its errors and suspensions reach the boundaries around the owner, not those around the
 * navigator, unless the screen or the navigator's `screenLayout` renders boundaries of its own. See
 * [Tabs Across Windows](https://gtkx.dev/v2/guide/tab-windows).
 *
 * @example
 * ```tsx
 * <Tabs.Navigator
 *     view={view}
 *     screenLayout={({ children }) => (
 *         <ErrorBoundary fallback={<GtkLabel label="This document failed." />}>
 *             <Suspense fallback={<AdwSpinner />}>{children}</Suspense>
 *         </ErrorBoundary>
 *     )}
 * >
 *     <Tabs.Screen name="Document" component={Document} />
 * </Tabs.Navigator>;
 * ```
 */
const TabViewScreenOwner = ({ children }: TabViewScreenOwnerProps): ReactNode => {
    const [store] = useState(createScreenStore);

    useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);

    useEffect(() => () => releaseScreens(store), [store]);

    return (
        <>
            <ScreenOwnerContext value={store}>{children}</ScreenOwnerContext>
            {store
                .getScreens()
                .map((record) => createPortal(<TabScreen record={record} />, record.host, record.screenKey))}
        </>
    );
};

export {
    type NavigatorScene,
    TabScreens,
    TabViewScreenOwner,
    type TabViewScreenOwnerProps,
    useKeptScreens,
    useScreenOwner,
};
