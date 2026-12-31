import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkWidgetProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { FiberProvider, useContextBridge } from "its-fine";
import {
    type ReactNode,
    Suspense,
    use,
    useImperativeHandle,
    useInsertionEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import { ErrorBoundary } from "react-error-boundary";
import { createSceneRoot, type Scene, type SceneRoot } from "./renderer.js";

class SceneCanvasBase extends Gtk.Widget {
    readonly scene: Scene = { rects: [], onCommit: () => this.queueDraw() };

    override vfuncSnapshot(snapshot: Gtk.Snapshot): void {
        using cr = snapshot.appendCairo(
            new Graphene.Rect().init(0, 0, this.getWidth(), this.getHeight()),
        );
        for (const { props, isHidden } of this.scene.rects) {
            if (isHidden) continue;
            cr.setSourceRgb(...props.color);
            cr.rectangle(props.x, props.y, props.width, props.height);
            cr.fill();
        }
    }
}

const SceneCanvasWidget = registerClass(SceneCanvasBase, {
    typeName: "ExampleSceneCanvas",
});
type SceneCanvasWidget = InstanceType<typeof SceneCanvasWidget>;

const SceneCanvasElement = createElementComponent<
    GtkWidgetProps<SceneCanvasWidget>
>("ExampleSceneCanvas", SceneCanvasWidget);

type SceneCanvasProps = Omit<GtkWidgetProps<SceneCanvasWidget>, "children"> & {
    children: ReactNode;
};

const Shown = ({ onShow }: { onShow: () => void }) => {
    useLayoutEffect(onShow);

    return null;
};

type Loading = { children: ReactNode; promise: Promise<never> };

const SceneView = ({ children, ref, ...props }: SceneCanvasProps) => {
    const [failure, setFailure] = useState<{ error: unknown } | null>(null);
    const [loading, setLoading] = useState<Loading | null>(null);
    const canvas = useRef<SceneCanvasWidget>(null);
    const root = useRef<SceneRoot | null>(null);
    const Bridge = useContextBridge();

    useImperativeHandle<SceneCanvasWidget | null, SceneCanvasWidget | null>(
        ref,
        () => canvas.current,
        [],
    );

    useInsertionEffect(() => () => root.current?.unmount(), []);

    useLayoutEffect(() => {
        if (canvas.current === null) return;
        root.current ??= createSceneRoot(canvas.current.scene);
        const showLoading = () =>
            setLoading({ children, promise: new Promise(() => {}) });
        root.current.render(
            <Bridge>
                <ErrorBoundary
                    fallback={null}
                    onError={(error) => setFailure({ error })}
                >
                    <Suspense fallback={<Shown onShow={showLoading} />}>
                        {children}
                        <Shown onShow={() => setLoading(null)} />
                    </Suspense>
                </ErrorBoundary>
            </Bridge>,
        );
    });

    if (failure !== null) throw failure.error;
    if (loading !== null && loading.children === children) {
        use(loading.promise);
    }

    return <SceneCanvasElement {...props} ref={canvas} />;
};

export const SceneCanvas = (props: SceneCanvasProps) => (
    <FiberProvider>
        <SceneView {...props} />
    </FiberProvider>
);
