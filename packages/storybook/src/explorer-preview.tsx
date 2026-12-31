import type { ReactNode } from "react";
import { markupEscapeText } from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar, AdwStatusPage, AdwToolbarView, AdwWindowTitle } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { normalizeError } from "@gtkx/utils";
import { Component, useEffect, useEffectEvent, useMemo, useState, useTransition } from "react";
import type { StoryEntry } from "./catalog.js";
import type { Args, ArgTypes, ComposedStory, StoryContext } from "./types.js";
import { ActionsPanel } from "./actions-panel.js";
import { ActionStore, bindActions } from "./actions.js";
import { useFailureAnnouncement } from "./announcement.js";
import { Controls } from "./controls.js";
import { isConditionalArgIncluded } from "./upstream.js";

type PreviewProps = {
    entry: StoryEntry;
};

type PreviewState = {
    story: ComposedStory;
    args: Args;
    generation: number;
    actions: ActionStore;
};

type BoundaryProps = { children: ReactNode; args: Args };
type BoundaryState = { error: Error | null; args: Args };
type SetupProps = PreviewProps & { args: Args; children: ReactNode };

type InspectorProps = PreviewProps &
    Pick<PreviewState, "actions" | "args" | "generation"> & { onChange: (args: Args) => void };

let previousCleanup: Promise<void> = Promise.resolve();

const previewMode = (story: ComposedStory): "content" | "window" | "dialog" => {
    const gtkx = story.parameters.gtkx;
    const mode = typeof gtkx === "object" && gtkx !== null && "preview" in gtkx ? gtkx.preview : "content";

    if (mode !== "content" && mode !== "window" && mode !== "dialog") {
        throw new Error("Unsupported GTKX story preview mode");
    }

    return mode;
};

const mapValue = (value: unknown, mapping: Record<string, unknown>): unknown => {
    const key = String(value);

    return Object.hasOwn(mapping, key) ? mapping[key] : value;
};

const mapArgs = (args: Args, argTypes: ArgTypes): Args =>
    Object.fromEntries(
        Object.entries(args).map(([argument, value]) => {
            const mapping = argTypes[argument]?.mapping;

            if (mapping === undefined) {
                return [argument, value];
            }

            return [
                argument,
                Array.isArray(value) ? value.map((item) => mapValue(item, mapping)) : mapValue(value, mapping),
            ];
        }),
    );

const includedArgs = (args: Args, argTypes: ArgTypes, globals: Args): Args =>
    Object.fromEntries(
        Object.entries(args).map(([argument, value]) => [
            argument,
            isConditionalArgIncluded(argTypes[argument] ?? {}, args, globals) ? value : undefined,
        ]),
    );

const PreviewContent = ({ story: Story, args }: { story: ComposedStory; args: Args }): ReactNode => {
    const mode = previewMode(Story);

    if (mode !== "content") {
        return (
            <>
                <AdwStatusPage
                    title={mode === "window" ? "Window preview" : "Dialog preview"}
                    iconName="window-new-symbolic"
                    description="The story owns its presentation. Reset to open it again."
                />
                {createPortal(<Story {...args} />, rootElement)}
            </>
        );
    }

    const margin = Story.parameters.layout === "fullscreen" ? 0 : 24;
    const align = Story.parameters.layout === "centered" ? Gtk.Align.CENTER : Gtk.Align.FILL;

    return (
        <GtkScrolledWindow hexpand vexpand propagateNaturalWidth propagateNaturalHeight>
            <GtkBox
                name="storybook-canvas"
                orientation={Gtk.Orientation.VERTICAL}
                halign={align}
                valign={align}
                marginTop={margin}
                marginBottom={margin}
                marginStart={margin}
                marginEnd={margin}
            >
                <Story {...args} />
            </GtkBox>
        </GtkScrolledWindow>
    );
};

const runBeforeEach = async (entry: StoryEntry, args: Args, cleanups: AsyncDisposableStack): Promise<void> => {
    await previousCleanup;
    const { args: initialArgs, parameters, globals } = entry.story;

    const context: StoryContext = {
        id: entry.id,
        name: entry.name,
        title: entry.title,
        args,
        initialArgs,
        viewMode: "story",
        parameters,
        globals,
    };

    for (const beforeEach of entry.beforeEach) {
        const cleanup = await beforeEach(context);

        if (cleanup) {
            cleanups.defer(async () => {
                await cleanup();
            });
        }
    }
};

const StorySetup = ({ entry, args, children }: SetupProps): ReactNode => {
    const [isReady, setIsReady] = useState(false);
    const [, startTransition] = useTransition();
    const setUp = useEffectEvent((cleanups: AsyncDisposableStack) => runBeforeEach(entry, args, cleanups));

    useEffect(() => {
        const cleanups = new AsyncDisposableStack();
        const setup = setUp(cleanups);

        startTransition(async () => {
            await setup;
            setIsReady(true);
        });

        return () => {
            const cleanUp = (): Promise<void> => cleanups.disposeAsync();
            previousCleanup = setup.then(cleanUp, cleanUp);
        };
    }, []);

    return isReady && children;
};

const usePreviewState = ({ entry }: PreviewProps) => {
    const [state, setState] = useState<PreviewState>(() => ({
        story: entry.story,
        args: { ...entry.story.args },
        generation: 0,
        actions: new ActionStore(),
    }));

    const boundArgs = useMemo(
        () =>
            includedArgs(
                bindActions(mapArgs(state.args, state.story.argTypes), state.story.argTypes, state.actions),
                state.story.argTypes,
                state.story.globals,
            ),
        [state.args, state.story.argTypes, state.story.globals, state.actions],
    );

    if (state.story !== entry.story) {
        setState({
            story: entry.story,
            args: { ...entry.story.args },
            generation: state.generation + 1,
            actions: new ActionStore(),
        });
    }

    const reset = (): void => {
        setState((current) => ({
            story: entry.story,
            args: { ...entry.story.args },
            generation: current.generation + 1,
            actions: new ActionStore(),
        }));
    };

    const onChange = (args: Args): void => {
        setState((current) => ({ ...current, args: { ...current.args, ...args } }));
    };

    return { state, boundArgs, reset, onChange };
};

const StoryInspector = ({ entry, actions, args, generation, onChange }: InspectorProps): ReactNode => (
    <GtkScrolledWindow name="storybook-inspector" widthRequest={280} hscrollbarPolicy={Gtk.PolicyType.NEVER} vexpand>
        <GtkBox
            orientation={Gtk.Orientation.VERTICAL}
            spacing={24}
            marginTop={18}
            marginBottom={18}
            marginStart={12}
            marginEnd={12}
        >
            <Controls
                key={generation}
                argTypes={entry.controls}
                args={args}
                globals={entry.story.globals}
                onChange={onChange}
            />
            <ActionsPanel store={actions} />
        </GtkBox>
    </GtkScrolledWindow>
);

const StorybookPreview = ({ entry }: PreviewProps): ReactNode => {
    const { state, boundArgs, reset, onChange } = usePreviewState({ entry });

    return (
        <AdwToolbarView
            hexpand
            vexpand
            top={
                <AdwHeaderBar
                    titleWidget={<AdwWindowTitle title={entry.name} subtitle={entry.title} />}
                    end={<GtkButton label="Reset story" onClicked={reset} />}
                />
            }
        >
            <GtkBox>
                <GtkBox orientation={Gtk.Orientation.VERTICAL} hexpand vexpand>
                    <PreviewBoundary key={state.generation} args={state.args}>
                        <StorySetup entry={entry} args={boundArgs}>
                            <PreviewContent story={entry.story} args={boundArgs} />
                        </StorySetup>
                    </PreviewBoundary>
                </GtkBox>
                <StoryInspector
                    entry={entry}
                    actions={state.actions}
                    args={state.args}
                    generation={state.generation}
                    onChange={onChange}
                />
            </GtkBox>
        </AdwToolbarView>
    );
};

const PreviewFailure = ({ error }: { error: Error }): ReactNode => {
    useFailureAnnouncement([{ title: "Preview failed", error }]);

    return (
        <AdwStatusPage
            name="storybook-preview-error"
            title="Preview failed"
            iconName="dialog-error-symbolic"
            description={
                markupEscapeText(error.message.slice(0, 500), -1) +
                "\n\nAdjust controls, reset the preview, or select another story to continue."
            }
        />
    );
};

class PreviewBoundary extends Component<BoundaryProps, BoundaryState> {
    static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): BoundaryState | null {
        return props.args === state.args ? null : { error: null, args: props.args };
    }

    static getDerivedStateFromError(error: unknown): Pick<BoundaryState, "error"> {
        return { error: normalizeError(error) };
    }

    override state: BoundaryState = { error: null, args: this.props.args };

    override render(): ReactNode {
        return this.state.error === null ? this.props.children : <PreviewFailure error={this.state.error} />;
    }
}

export { StorybookPreview };
