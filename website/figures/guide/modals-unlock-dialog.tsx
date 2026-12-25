import * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkPasswordEntry } from "@gtkx/jsx/gtk";
import { useRef, useState } from "react";

export function UnlockDialog({
    unlock,
}: {
    unlock: (password: string) => Promise<boolean>;
}) {
    const [prompt, setPrompt] = useState<string | null>("Enter the password.");
    const entry = useRef<Gtk.PasswordEntry>(null);

    const respond = async (id: string) => {
        const password = id === "unlock" ? entry.current?.getText() : undefined;
        setPrompt(null);
        if (password !== undefined && !(await unlock(password))) {
            setPrompt("Wrong password. Try again.");
        }
    };

    if (prompt === null) {
        return null;
    }

    return (
        <AdwAlertDialog
            heading="Unlock"
            body={prompt}
            defaultResponse="unlock"
            closeResponse="cancel"
            responses={[
                { id: "cancel", label: "Cancel" },
                {
                    id: "unlock",
                    label: "Unlock",
                    appearance: Adw.ResponseAppearance.SUGGESTED,
                },
            ]}
            onResponse={(id) => {
                void respond(id);
            }}
        >
            <GtkPasswordEntry
                ref={entry}
                accessibleLabel="Password"
                activatesDefault
            />
        </AdwAlertDialog>
    );
}
