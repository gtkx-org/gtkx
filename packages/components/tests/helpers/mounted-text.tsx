import { GtkLabel } from "@gtkx/jsx/gtk";
import { type ReactNode, useEffect } from "react";

/** A label that keeps its text in `mounted` while it is mounted. */
function MountedText({ text, mounted }: { text: string; mounted: Set<string> }): ReactNode {
    useEffect(() => {
        mounted.add(text);

        return () => {
            mounted.delete(text);
        };
    }, [mounted, text]);

    return <GtkLabel label={text} />;
}

export { MountedText };
