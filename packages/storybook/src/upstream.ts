import type { InputType, ProjectAnnotations } from "storybook/internal/types";
import type {
    Args,
    ComponentMeta,
    ComposedStory,
    NativeRenderer,
    Preview,
    StoryAnnotations,
    StoryRender,
} from "./types.js";

type StoryRenderer<TArgs extends object> = Pick<ProjectAnnotations<NativeRenderer<TArgs>>, "renderToCanvas"> & {
    render: StoryRender<TArgs>;
};

type ComposeStory = <TArgs extends object>(
    ...annotations: [
        story: Omit<StoryAnnotations<TArgs>, "play">,
        meta: Omit<ComponentMeta<TArgs>, "play">,
        preview: Preview,
        renderer: StoryRenderer<TArgs>,
        exportName?: string,
    ]
) => ComposedStory<TArgs>;

const EXPECT = Symbol.for("expect-global");
/* TODO: Load Storybook's modules here and put the global that Vitest reads to check the assertions of each test back
 * after them, because they replace it. Import them statically once a Storybook release keeps that global.
 * https://github.com/gtkx-org/gtkx/issues/3515
 */
const vitestExpect: unknown = Reflect.get(globalThis, EXPECT);
const { composeStory } = await import("storybook/preview-api");
const csf = await import("storybook/internal/csf");
Reflect.set(globalThis, EXPECT, vitestExpect);

const composeStoryAnnotations = composeStory as ComposeStory;
const isConditionalArgIncluded: (argType: InputType, args: Args, globals: Args) => boolean = csf.includeConditionalArg;
const isExportStory: (exportName: string, meta: ComponentMeta<Args>) => boolean | null = csf.isExportStory;
const storyNameFromExport: (exportName: string) => string = csf.storyNameFromExport;

export { composeStoryAnnotations, isConditionalArgIncluded, isExportStory, storyNameFromExport };
