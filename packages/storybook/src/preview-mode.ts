import type { ComposedStory } from "./types.js";

const previewMode = ({
    parameters: { gtkx },
}: Pick<ComposedStory, "parameters">): "content" | "window" | "dialog" => {
    const mode = typeof gtkx === "object" && gtkx !== null && "preview" in gtkx ? gtkx.preview : "content";

    if (mode !== "content" && mode !== "window" && mode !== "dialog") {
        throw new Error("Unsupported GTKX story preview mode");
    }

    return mode;
};

export { previewMode };
