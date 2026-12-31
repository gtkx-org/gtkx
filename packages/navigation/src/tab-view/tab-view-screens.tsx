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
import { useWaitingFocus } from "./screen-host.js";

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
    ownScene?: TabScene;
};

type TabScreensProps = {
    store: PageStore;
    scenes: ReadonlyMap<PageRecord, NavigatorScene>;
};

/** Props of {@link TabViewScreenOwner}. */
type TabViewScreenOwnerProps = {
    /** The windows whose tab view navigators pass their screens to the owner. */
    children: ReactNode;
};

const ScreenOwnerContext = createContext<ScreenStore | null>(null);

const useScreenOwner = (): ScreenStore | null => use(ScreenOwnerContext);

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

const TabScreen = ({ record, ownScene }: TabScreenProps): ReactNode => {
    const [movedScene, show] = useState<TabScene | undefined>(undefined);
    const scene = ownScene ?? (record.holder === record.home ? undefined : movedScene);

    useLayoutEffect(() => {
        setOutlet(record, show);
    }, [record]);

    useWaitingFocus(record.host);

    return scene === undefined ? null : (
        <Activity mode={scene === ownScene || record.holder.isMounted() ? "visible" : "hidden"}>
            <TabSceneContent scene={scene} />
        </Activity>
    );
};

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
