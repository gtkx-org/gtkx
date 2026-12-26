import * as Adw from "@gtkx/gi/adw";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkEntry } from "@gtkx/jsx/gtk";
import { useState } from "react";

export function RenameDialog({
    onRename,
    onClose,
}: {
    onRename: (name: string) => void;
    onClose: () => void;
}) {
    const [name, setName] = useState("");

    return (
        <AdwAlertDialog
            heading="Rename"
            body="Pick a new name for this list."
            defaultResponse="rename"
            closeResponse="cancel"
            responses={[
                { id: "cancel", label: "Cancel" },
                {
                    id: "rename",
                    label: "Rename",
                    appearance: Adw.ResponseAppearance.SUGGESTED,
                    isEnabled: name !== "",
                },
            ]}
            onResponse={(id) => {
                if (id === "rename") onRename(name);
                onClose();
            }}
        >
            <GtkEntry
                text={name}
                placeholderText="List name"
                activatesDefault
                onChanged={(entry) => setName(entry.getText())}
            />
        </AdwAlertDialog>
    );
}
