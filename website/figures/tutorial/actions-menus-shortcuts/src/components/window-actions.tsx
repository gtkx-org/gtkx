import { StatefulAction, useToast } from "@gtkx/components";
import { useTranslation } from "@gtkx/i18n";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { openNote } from "../navigation.js";
import { useNotesStore } from "../notes/notes-store.js";
import type { Dialog } from "./dialogs.js";

const message = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

const useNoteCommands = () => {
    const { t } = useTranslation();
    const create = useNotesStore((state) => state.create);
    const { show } = useToast();

    const showError = (error: unknown): void => {
        show({ useMarkup: false, title: message(error) });
    };

    const newNote = async (): Promise<void> => {
        openNote(await create(t("Untitled"), ""));
    };

    return {
        newNote: () => newNote().catch(showError),
    };
};

type WindowActionsProps = {
    preview: boolean;
    onPreviewChange: (preview: boolean) => void;
    onShowDialog: (dialog: Dialog) => void;
};

const WindowActions = ({
    preview,
    onPreviewChange,
    onShowDialog,
}: WindowActionsProps) => {
    const { newNote } = useNoteCommands();

    return (
        <>
            <GSimpleAction name="new-note" onActivate={() => void newNote()} />
            <StatefulAction
                name="preview"
                state={preview}
                onStateChange={onPreviewChange}
            />
            <GSimpleAction
                name="shortcuts"
                onActivate={() => onShowDialog({ kind: "shortcuts" })}
            />
            <GSimpleAction
                name="about"
                onActivate={() => onShowDialog({ kind: "about" })}
            />
        </>
    );
};

export { WindowActions };
