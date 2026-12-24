import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { createRoot } from "@gtkx/react";
import { type ReactNode, useEffect } from "react";

const Mounted = (): ReactNode => {
    useEffect(() => {
        process.stdout.write("mounted\n");
    }, []);

    return null;
};

createRoot().render(
    <AdwApplication
        applicationId="org.gtkx.applicationhelp"
        actions={<Mounted />}
        startupChildren={<Mounted />}
        optionContextParameterString="[FILE…]"
        optionContextSummary="Write Markdown notes kept as plain files."
        optionContextDescription="Notes are kept in the Documents folder."
    >
        <AdwApplicationWindow />
    </AdwApplication>,
);
