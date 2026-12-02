import * as Adw from "@gtkx/gi/adw";
import { t } from "@gtkx/i18n";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkEntry } from "@gtkx/jsx/gtk";
import { useState } from "react";
import { isValidName } from "../notes/files.js";
import { useNotesStore } from "../notes/notes-store.js";

type RenameDialogProps = {
    name: string;
    onRename: (name: string) => void;
    onClose: () => void;
};

const RenameDialog = ({ name, onRename, onClose }: RenameDialogProps) => {
    const [draft, setDraft] = useState(name);
    const isTaken = useNotesStore((state) => state.notes?.has(draft) === true);
    const canRename = draft !== name && isValidName(draft) && !isTaken;

    return (
        <AdwAlertDialog
            heading={t("Rename Note")}
            defaultResponse="rename"
            closeResponse="cancel"
            responses={[
                { id: "cancel", label: t("Cancel") },
                {
                    id: "rename",
                    label: t("Rename"),
                    appearance: Adw.ResponseAppearance.SUGGESTED,
                    isEnabled: canRename,
                },
            ]}
            onResponse={(id) => {
                if (id === "rename" && canRename) {
                    onRename(draft);
                }
                onClose();
            }}
        >
            <GtkEntry
                text={draft}
                accessibleLabel={t("Note name")}
                activatesDefault
                onChanged={(self) => {
                    setDraft(self.text);
                }}
            />
        </AdwAlertDialog>
    );
};

export { RenameDialog };
