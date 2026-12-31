import type { Context, ReactNode } from "react";
import { createPortal, useSignal } from "@gtkx/react";
import { FiberProvider, useContextMap } from "its-fine";
import {
    Activity,
    cloneElement,
    createContext,
    memo,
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
import { useHasLoaded } from "../shared/use-has-loaded.js";
import {
    createScreenStore,
    discardTabs,
    finishMove,
    isOpenElsewhere,
    keepScreens,
    releaseScreens,
    setOutlet,
    showScene,
} from "./page-registry.js";
import { useWaitingFocus } from "./screen-host.js";
import { focusedKey } from "./tab-view-router.js";

type NavigatorScene = Omit<TabScene, "contexts">;
type TabContentProps = Pick<TabScene, "descriptor" | "isFocused">;

type TabSceneProps = {
    scene: TabScene;
};

type HeldTabProps = TabScene & {
    record: PageRecord;
    home: ScreenStore;
    isArriving: boolean;
};

type TabScreenProps = {
    record: PageRecord;
    ownScene: TabScene | undefined;
    isElsewhere: boolean;
    isHolderMounted: boolean;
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

const emitFocus = ({ navigation, descriptor }: TabScene): void => {
    const { key } = descriptor.route;

    if (navigation.isFocused() && focusedKey(navigation.getState()) === key) {
        navigation.emit({ type: "focus", target: key });
    }
};

const isSameScene = (previous: TabScene | undefined, next: TabScene | undefined): boolean =>
    previous === next ||
    (previous !== undefined &&
        next !== undefined &&
        previous.holder === next.holder &&
        previous.navigation === next.navigation &&
        previous.descriptor === next.descriptor &&
        previous.isFocused === next.isFocused &&
        previous.contexts === next.contexts);

const isSameScreen = (previous: TabScreenProps, next: TabScreenProps): boolean =>
    previous.record === next.record &&
    previous.isElsewhere === next.isElsewhere &&
    previous.isHolderMounted === next.isHolderMounted &&
    isSameScene(previous.ownScene, next.ownScene);

const TabContent = ({ descriptor, isFocused }: TabContentProps): ReactNode => {
    const hasLoaded = useHasLoaded(isFocused || descriptor.options.lazy === false);

    return hasLoaded ? cloneElement(descriptor.render(), { key: "screen" }) : null;
};

const TabSceneContent = ({ scene }: TabSceneProps): ReactNode => {
    const { holder, descriptor, isFocused, contexts } = scene;
    const lastHolder = useRef(holder);

    const handleHolderChange = useEffectEvent(() => {
        if (lastHolder.current !== holder) {
            lastHolder.current = holder;
            emitFocus(scene);
        }
    });

    useEffect(() => {
        handleHolderChange();
    }, [holder]);

    return [...contexts].reduce<ReactNode>(
        (children, [ScreenContext, value]) => <ScreenContext value={value}>{children}</ScreenContext>,
        <TabContent descriptor={descriptor} isFocused={isFocused} />,
    );
};

const TabScreen = memo(({ record, ownScene, isElsewhere, isHolderMounted }: TabScreenProps): ReactNode => {
    const [movedScene, show] = useState<TabScene | undefined>(undefined);
    const scene = ownScene ?? (isElsewhere ? movedScene : undefined);

    useLayoutEffect(() => {
        setOutlet(record, show);
    }, [record]);

    useWaitingFocus(record.host);

    return scene === undefined ? null : (
        <Activity mode={scene === ownScene || isHolderMounted ? "visible" : "hidden"}>
            <TabSceneContent scene={scene} />
        </Activity>
    );
}, isSameScreen);

const HeldTab = memo(({ record, home, isArriving, ...scene }: HeldTabProps): ReactNode => {
    const { holder, descriptor } = scene;
    const { navigation } = descriptor;
    const contexts = new Map<Context<unknown>, unknown>();

    for (const context of record.contexts ?? scene.contexts.keys()) {
        contexts.set(context, use(context));
    }

    useLayoutEffect(() => {
        if (record.holder !== holder) {
            return;
        }

        showScene(record, { ...scene, contexts });

        if (isArriving) {
            finishMove(record);
        }
    });

    useEffect(
        () =>
            navigation.addListener("beforeRemove", () => {
                home.refresh();
            }),
        [home, navigation],
    );

    useSignal(record.host, "notify::root", holder.refresh);

    return null;
});

const useKeptScreens = (store: PageStore): void => {
    useInsertionEffect(
        () => () => {
            queueMicrotask(() => {
                discardTabs(store);
            });
        },
        [store],
    );

    useEffect(() => keepScreens(store), [store]);
};

const useSurroundingContexts = (): TabScene["contexts"] => {
    const current = useContextMap();
    const [contexts, setContexts] = useState<TabScene["contexts"]>(() => new Map(current));

    if ([...current].some(([context, value]) => !Object.is(contexts.get(context), value))) {
        setContexts(new Map(current));
    }

    return contexts;
};

const renderScreen = (record: PageRecord, ownScene?: TabScene): ReactNode =>
    createPortal(
        <TabScreen
            record={record}
            ownScene={ownScene}
            isElsewhere={isOpenElsewhere(record)}
            isHolderMounted={record.holder.isMounted()}
        />,
        record.host,
        record.screenKey,
    );

const NavigatorScreens = ({ store, scenes }: TabScreensProps): ReactNode => {
    const contexts = useSurroundingContexts();

    return (
        <>
            {[...scenes].map(([record, scene]) => (
                <HeldTab
                    key={record.screenKey}
                    record={record}
                    home={record.home}
                    isArriving={record.leaving.size > 0}
                    contexts={contexts}
                    {...scene}
                />
            ))}
            {store.getScreens().map((record) => {
                const scene = scenes.get(record);

                return renderScreen(record, scene === undefined ? undefined : { ...scene, contexts });
            })}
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
 * An update that closes a tab and removes its data doesn't render the screen again. An update that removes the whole
 * navigator does, so remove the data of its tabs in a later update, or let the screens render without it.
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
            {store.getScreens().map((record) => renderScreen(record))}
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
