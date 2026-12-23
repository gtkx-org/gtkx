import { defineConfig, mergeConfig } from "@gtkx/config";
import e2e from "./gtkx.config.js";

const DECLARED_PROPS = "./tests/fixtures/declared-props.js";

export default mergeConfig(
    e2e,
    defineConfig({
        elements: {
            behaviors: "./tests/fixtures/behaviors.ts",
            config: {
                GtkDrawingArea: { component: { module: "./tests/fixtures/captioned.tsx", export: "captioned" } },
                GtkxE2eTagged: { props: { module: DECLARED_PROPS, export: "TaggedProps", constructOnly: ["code"] } },
                GtkxE2eShelf: { props: { module: DECLARED_PROPS, export: "ShelfProps", composition: "factory" } },
                GtkShortcutTrigger: {
                    props: { module: DECLARED_PROPS, export: "TriggerProps", constructOnly: ["label"] },
                },
                GtkxE2eLeaf: {
                    isLazy: true,
                    props: { module: DECLARED_PROPS, export: "LeafProps", constructOnly: ["owner"] },
                },
            },
        },
    }),
);
