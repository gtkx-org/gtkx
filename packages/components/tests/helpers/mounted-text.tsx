import { GtkLabel } from "@gtkx/jsx/gtk";
import { type ReactNode, useEffect } from "react";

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
