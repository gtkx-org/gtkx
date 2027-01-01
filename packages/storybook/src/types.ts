import type * as Gtk from "@gtkx/gi/gtk";
import type { BoundQueries, UserEvent } from "@gtkx/testing";
import type { ComponentType, ReactNode } from "react";
import type {
    ArgsFromMeta,
    BeforeEach as StorybookBeforeEach,
    ComponentAnnotations,
    GlobalTypes,
    Renderer,
    StoryAnnotations as StorybookAnnotations,
    ArgTypes as StorybookArgTypes,
    StoryContext as StorybookContext,
} from "storybook/internal/types";

/** Named values supplied to a story, including component props and custom render args. */
type Args = Record<string, unknown>;

/** Storybook renderer types for React content rendered as native GTK widgets. */
type NativeRenderer<TArgs extends object = Args> = Renderer & {
    /** React component receiving the story's args. */
    component: ComponentType<TArgs>;
    /** React content returned by story rendering. */
    storyResult: ReactNode;
    /** Native widget type representing the preview canvas. */
    canvasElement: Gtk.Widget;
};

/**
 * Explicit argument metadata used to configure native controls and named actions. An argument gets a native control
 * only when its entry sets `control`, as a string or `{ type }`, to `boolean`, `text`, `number`, `range`, `select`,
 * `radio`, `inline-radio`, `color` or `object`; another control type shows an unsupported-control row. `color` opens
 * GTK's color dialog and passes a CSS color, such as `rgb(53,132,228)`. `object` takes an array or an object as JSON,
 * and the component keeps the last value while the text is not valid. A boolean, number or color that the story leaves
 * unset has a button that sets it. Controls are not inferred from the args, so an argument without `control` has no row
 * and needs no `control: false`. `control: false`, or a `control` object with `disable: true`, keeps the argument's row
 * without a control; `table.readonly: true` shows a disabled control, and `table.disable: true` hides the row. The
 * component still receives the argument with each of these settings. A conditional `if` hides the row, and passes the
 * argument as `undefined`, while its arg or global condition is false. An entry's `action` string names the callback's
 * calls in the action panel; an asynchronous callback is recorded once when it settles. The component receives what the
 * callback returns or throws, and a returned promise fulfills or rejects as the callback's own does.
 */
type ArgTypes<TArgs extends object = Args> = Partial<StorybookArgTypes<TArgs>>;

/** Composed story identity, args, and annotations available to render functions and decorators. */
type StoryContext<TArgs extends object = Args> = Pick<
    StorybookContext<NativeRenderer<TArgs>, TArgs>,
    "id" | "name" | "title" | "args" | "initialArgs" | "viewMode"
> & {
    /** Parameters merged from preview, component metadata, and the story. */
    parameters: Args;
    /** Global values after applying preview defaults and metadata or story overrides. */
    globals: Args;
};

/** Renders native React content from the current story args and composition context. */
type StoryRender<TArgs extends object = Args> = (args: TArgs, context: StoryContext<TArgs>) => ReactNode;

/** Values a decorator can override when invoking the decorated story. */
type StoryContextUpdate<TArgs extends object = Args> = {
    /** Partial args merged into the current invocation without changing composed defaults. */
    args?: Partial<TArgs>;
    /** Global values overridden for the decorated invocation. */
    globals?: Args;
};

/** Wraps story content and can override args or globals when invoking the supplied Story function. */
type Decorator<TArgs extends object = Args> = (
    Story: (update?: StoryContextUpdate<TArgs>) => ReactNode,
    context: StoryContext<TArgs>,
) => ReactNode;

/**
 * Prepares the state a story reads, such as a store, and can return a function that restores it. Either can be
 * asynchronous.
 */
type BeforeEach<TArgs extends object = Args> = (context: StoryContext<TArgs>) => ReturnType<StorybookBeforeEach>;

/** Story context with what a play function needs to use the rendered story. */
type PlayContext<TArgs extends object = Args> = StoryContext<TArgs> & {
    /** Window that shows the story. */
    canvasElement: Gtk.Widget;
    /** Queries of `@gtkx/testing` that search `canvasElement`. */
    canvas: BoundQueries;
    /** The `userEvent` of `@gtkx/testing`. */
    userEvent: UserEvent;
    /** Calls the given function. The label describes the interactions in it. */
    step: (label: string, play: PlayFunction<TArgs>) => Promise<void> | void;
};

/** Uses a rendered story as a person would, such as by clicking its buttons. */
type PlayFunction<TArgs extends object = Args> = (context: PlayContext<TArgs>) => Promise<void> | void;

/** Shared CSF annotations accepted at preview, component, and story scope. */
type Annotations<TArgs extends object> = {
    /** Default args, with more specific annotation scopes taking precedence. */
    args?: Partial<TArgs>;
    /** Explicit argument descriptions, controls, and action registrations. */
    argTypes?: ArgTypes<TArgs>;
    /**
     * Parameters merged across scopes, including native preview and layout settings. `gtkx.preview` is `"content"`, the
     * default, for a story shown inside the explorer window, and `"window"` or `"dialog"` for one that presents its own
     * window or dialog. A content story gets a margin in the explorer window; Storybook's `layout` parameter set to
     * `"centered"` centers it, and `"fullscreen"` drops the margin. The close button of a header bar in a content story
     * closes the explorer, so show a component that has its own header bar in a window, with `"window"`.
     */
    parameters?: Args;
    /** Wrappers composed around the story's render function. */
    decorators?: Decorator<Simplify<TArgs>> | Decorator<Simplify<TArgs>>[];
    /** Custom renderer used in place of the component or a less specific render annotation. */
    render?: StoryRender<TArgs>;
    /**
     * Functions the explorer runs before it renders the story, those of the preview first and the story's own last.
     * It runs the functions they return, in reverse order, when another story is selected, when this one is reset or
     * reloaded, and when the explorer closes. In a test, `run` of a composed story runs both. Rendering the composed
     * story as a component runs neither.
     */
    beforeEach?: BeforeEach<TArgs> | BeforeEach<TArgs>[];
    /**
     * Storybook tags composed with tags from other annotation scopes. The explorer lists stories whose tags include
     * `dev`, which every story has by default; `tags: ["!dev"]` leaves a story out of the navigator, and
     * `composeStories` still returns it.
     */
    tags?: string[];
};

/** Default export metadata describing a component's stories and their shared annotations. */
type ComponentMeta<TArgs extends object> = Annotations<TArgs> &
    Pick<ComponentAnnotations<NativeRenderer<TArgs>, TArgs>, "title" | "id" | "includeStories" | "excludeStories"> & {
        /** Component rendered with story args when no custom render annotation applies. */
        component?: ComponentType<TArgs>;
        /** Play function of the stories that have none of their own. */
        play?: PlayFunction<TArgs>;
        /** Global overrides shared by this component's stories. */
        globals?: Args;
    };

/** Props a component declares, which are inferred as `object` when it declares none. */
type DeclaredProps<Props extends object> = [keyof Props] extends [never] ? Record<never, never> : Props;

/** Resolves a component's props or accepts an explicitly supplied args object type. */
type ComponentOrProps<T> =
    T extends ComponentType<infer Props extends object> ? DeclaredProps<Props> : T extends object ? T : Args;

/** Presents combined inferred args as a single object type. */
type Simplify<T> = { [Key in keyof T]: T[Key] };

/** Infers story args from component props, render functions, decorators, or declared defaults. */
type ArgsFrom<T> = T extends { component?: infer Component; render?: unknown; decorators?: unknown }
    ? Simplify<
          (NonNullable<Component> extends ComponentType<infer Props extends object> ? DeclaredProps<Props> : object) &
              ArgsFromMeta<NativeRenderer, T>
      >
    : T extends { args: infer Defaults extends object }
      ? Defaults
      : Args;

/** CSF3 default export metadata typed from a React component or an explicit args type. */
type Meta<T = Args> = ComponentMeta<ComponentOrProps<T>>;

/** Annotations for one CSF3 story object, including its display name and global overrides. */
type StoryAnnotations<TArgs extends object> = Annotations<TArgs> & {
    /** Display name overriding the name derived from the story's named export. */
    name?: string;
    /** Function that `run` of the composed story calls once the story is rendered. The explorer does not call it. */
    play?: PlayFunction<TArgs>;
    /** Global overrides applied specifically to this story. */
    globals?: Args;
};

/** Extracts args already defaulted by component metadata. */
type DefaultArgs<T> = T extends { args: infer Defaults } ? Defaults : Record<never, never>;

/** Makes args with metadata defaults optional while preserving other required args. */
type RequiredStoryArgs<T, TArgs extends object> = Omit<TArgs, keyof DefaultArgs<T>> &
    Partial<Pick<TArgs, keyof TArgs & keyof DefaultArgs<T>>>;

/** CSF3 story object inferred from metadata, a React component, or an explicit args type. */
type StoryObj<T = Args> = T extends { component?: unknown; render?: unknown; decorators?: unknown; args?: unknown }
    ? StoryAnnotations<ArgsFrom<T>> &
          Pick<
              StorybookAnnotations<NativeRenderer<ArgsFrom<T>>, ArgsFrom<T>, RequiredStoryArgs<T, ArgsFrom<T>>>,
              "args"
          >
    : StoryAnnotations<ComponentOrProps<T>>;

/** Project annotations shared by all composed stories. */
type Preview = Annotations<Args> & {
    /** Initial global values available in story rendering and decorators. */
    initialGlobals?: Args;
    /** Storybook metadata describing global values; native toolbar controls are not provided. */
    globalTypes?: GlobalTypes;
};

/** Renderable story with merged annotations; props override its composed default args. */
type ComposedStory<TArgs extends object = Args> = ((args: Partial<TArgs>) => ReactNode) & {
    /** Default args merged across preview, component metadata, and story annotations. */
    args: Partial<TArgs>;
    /** Composed argument metadata available to native controls and actions. */
    argTypes: ArgTypes<TArgs>;
    /** Composed parameters available to the renderer and explorer. */
    parameters: Args;
    /** Composed global values available in story context. */
    globals: Args;
    /** Storybook identifier derived from component identity and the story export. */
    id: string;
    /** Story name attached by Storybook's portable composition API. */
    storyName: string;
    /** Tags resulting from composition across annotation scopes. */
    tags: string[];
    /**
     * Runs the story in a test: its `beforeEach` functions, then `render` of `@gtkx/testing`, which the project must
     * have installed, then its `play` function. A story whose `gtkx.preview` parameter is `"window"` or `"dialog"` is
     * rendered outside the test window. The next `run` of any story, or the `cleanup` of `@gtkx/testing` after the
     * test, unmounts the story and then runs the functions that `beforeEach` returned.
     *
     * @param context Values that replace those of the story, such as `{ args: { ...Story.args, label: "Open" } }`.
     * @throws If a `beforeEach` function, the render or the `play` function fails.
     */
    run: (context?: Partial<StoryContext<Partial<TArgs>>>) => Promise<void>;
};

/** Imported CSF module containing default metadata and named story exports. */
type StoryModule = {
    /** Component metadata validated when the module is composed. */
    default: unknown;
};

/** Whether a story's declared args name only args of the component metadata, as stories typed from the metadata do. */
type IsMetaArgs<TArgs, TMetaArgs> = [Exclude<keyof TArgs, keyof TMetaArgs>] extends [never] ? true : false;

/** Args of a story export: the component metadata's args, or the args type the story declares itself. */
type StoryArgs<TModule extends StoryModule, TStory> =
    TStory extends StoryAnnotations<infer TArgs extends object>
        ? IsMetaArgs<TArgs, ArgsFrom<TModule["default"]>> extends true
            ? TStory extends StoryAnnotations<ArgsFrom<TModule["default"]>>
                ? ArgsFrom<TModule["default"]>
                : TArgs
            : TArgs
        : never;

/** Named module exports whose types match CSF3 stories, excluding module bookkeeping. */
type StoryKeys<TModule extends StoryModule> = {
    [Key in keyof TModule]: Key extends "default" | "__esModule" | "__namedExportsOrder"
        ? never
        : [StoryArgs<TModule, TModule[Key]>] extends [never]
          ? never
          : Key;
}[keyof TModule] &
    string;

/** Composed stories keyed by their original named exports. */
type ComposedStories<TModule extends StoryModule> = {
    [Key in StoryKeys<TModule>]: ComposedStory<StoryArgs<TModule, TModule[Key]>>;
};

export type {
    Annotations,
    Args,
    ArgTypes,
    BeforeEach,
    ComponentMeta,
    ComposedStories,
    ComposedStory,
    Decorator,
    Meta,
    NativeRenderer,
    PlayContext,
    PlayFunction,
    Preview,
    StoryAnnotations,
    StoryContext,
    StoryContextUpdate,
    StoryModule,
    StoryObj,
    StoryRender,
};
