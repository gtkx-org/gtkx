import { createContext, type ReactNode } from "react";
import Reconciler from "react-reconciler";
import {
    ConcurrentRoot,
    DefaultEventPriority,
    NoEventPriority,
} from "react-reconciler/constants.js";

export type RectProps = {
    x: number;
    y: number;
    width: number;
    height: number;
    color: [red: number, green: number, blue: number];
};

export type Rect = { props: RectProps; isHidden: boolean };
export type Scene = { rects: Rect[]; onCommit: () => void };

const place = (scene: Scene, rect: Rect, before?: Rect): void => {
    const index = scene.rects.indexOf(rect);
    if (index !== -1) scene.rects.splice(index, 1);
    if (before === undefined) scene.rects.push(rect);
    else scene.rects.splice(scene.rects.indexOf(before), 0, rect);
};

const remove = (scene: Scene, rect: Rect): void => {
    scene.rects.splice(scene.rects.indexOf(rect), 1);
};

const hostContext = {};
let updatePriority: number = NoEventPriority;

const reconciler = Reconciler({
    rendererPackageName: "example-scene",
    rendererVersion: "1.0.0",
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    isPrimaryRenderer: false,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    createInstance: (_type: string, props: RectProps): Rect => ({
        props,
        isHidden: false,
    }),
    createTextInstance: (): Rect => {
        throw new Error("A scene cannot hold text");
    },
    appendInitialChild: (): void => {
        throw new Error("A scene rect cannot hold children");
    },
    finalizeInitialChildren: (): boolean => false,
    shouldSetTextContent: (): boolean => false,
    getRootHostContext: () => hostContext,
    getChildHostContext: () => hostContext,
    getPublicInstance: (rect: Rect): Rect => rect,
    prepareForCommit: (): null => null,
    resetAfterCommit: (scene: Scene): void => scene.onCommit(),
    preparePortalMount: (): void => undefined,
    clearContainer: (scene: Scene): void => {
        scene.rects.length = 0;
    },
    appendChildToContainer: place,
    insertInContainerBefore: place,
    removeChildFromContainer: remove,
    commitUpdate: (
        rect: Rect,
        _type: string,
        _old: RectProps,
        next: RectProps,
    ) => {
        rect.props = next;
    },
    hideInstance: (rect: Rect): void => {
        rect.isHidden = true;
    },
    unhideInstance: (rect: Rect): void => {
        rect.isHidden = false;
    },
    detachDeletedInstance: (): void => undefined,
    getInstanceFromNode: (): null => null,
    beforeActiveInstanceBlur: (): void => undefined,
    afterActiveInstanceBlur: (): void => undefined,
    prepareScopeUpdate: (): void => undefined,
    getInstanceFromScope: (): null => null,
    setCurrentUpdatePriority: (priority: number): void => {
        updatePriority = priority;
    },
    getCurrentUpdatePriority: (): number => updatePriority,
    resolveUpdatePriority: (): number =>
        updatePriority === NoEventPriority
            ? DefaultEventPriority
            : updatePriority,
    resetFormInstance: (): void => undefined,
    requestPostPaintCallback: (): void => undefined,
    shouldAttemptEagerTransition: (): boolean => false,
    trackSchedulerEvent: (): void => undefined,
    resolveEventType: (): null => null,
    resolveEventTimeStamp: (): number => -1,
    maySuspendCommit: (): boolean => false,
    maySuspendCommitOnUpdate: (): boolean => false,
    maySuspendCommitInSyncRender: (): boolean => false,
    preloadInstance: (): boolean => true,
    startSuspendingCommit: (): void => undefined,
    suspendInstance: (): void => undefined,
    suspendOnActiveViewTransition: (): void => undefined,
    waitForCommitToBeReady: (): null => null,
    getSuspendedCommitReason: (): null => null,
    NotPendingTransition: null,
    HostTransitionContext: createContext(null),
    extraDevToolsConfig: null,
    bindToConsole: (): (() => void) => () => undefined,
});
reconciler.injectIntoDevTools();

export type SceneRoot = {
    render: (element: ReactNode) => void;
    unmount: () => void;
};

export const createSceneRoot = (scene: Scene): SceneRoot => {
    const root: unknown = reconciler.createContainer(
        scene,
        ConcurrentRoot,
        null,
        false,
        null,
        "",
        console.error,
        () => undefined,
        console.error,
        () => undefined,
        null,
    );
    const render = (element: ReactNode): void => {
        reconciler.updateContainerSync(element, root, null, null);
        reconciler.flushSyncWork();
    };

    return { render, unmount: () => render(null) };
};
