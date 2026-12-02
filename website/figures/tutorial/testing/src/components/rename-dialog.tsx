import * as Adw from "@gtkx/gi/adw";
import { useTranslation } from "@gtkx/i18n";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkEntry } from "@gtkx/jsx/gtk";
import { useState } from "react";
import { isValidName } from "../notes/files.js";
import { useNotesStore } from "../notes/notes-store.js";
import { useNoteCommands } from "./window-actions.js";

type RenameDialogProps = { name: string; onClose: () => void };

const RenameDialog = ({ name, onClose }: RenameDialogProps) => {
    const { t } = useTranslation();
    const { renameNote } = useNoteCommands();
    const [draft, setDraft] = useState(name);
    const isTaken = useNotesStore((state) => state.notes.has(draft));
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
                    void renameNote(name, draft);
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
