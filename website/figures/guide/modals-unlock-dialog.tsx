import * as Adw from "@gtkx/gi/adw";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkPasswordEntry } from "@gtkx/jsx/gtk";
import { useState } from "react";

export function UnlockDialog({
    unlock,
}: {
    unlock: (password: string) => Promise<boolean>;
}) {
    const [prompt, setPrompt] = useState<string | null>("Enter the password.");
    const [password, setPassword] = useState("");

    const respond = async (id: string) => {
        setPrompt(null);
        setPassword("");
        if (id === "unlock" && !(await unlock(password))) {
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
                accessibleLabel="Password"
                activatesDefault
                onChanged={(self) => {
                    setPassword(self.text);
                }}
            />
        </AdwAlertDialog>
    );
}
