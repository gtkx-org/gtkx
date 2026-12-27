import { StatefulAction, useToast } from "@gtkx/components";
import { useTranslation } from "@gtkx/i18n";
import { GSimpleAction } from "@gtkx/jsx/gio";
import type { Dialog } from "../dialogs/dialogs.js";
import { closeNoteIfOpen, openNote, useOpenNoteName } from "../navigation.js";
import { useNotesStore } from "../notes/notes-store.js";

const message = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

export const useNoteCommands = () => {
    const { t } = useTranslation();
    const create = useNotesStore((state) => state.create);
    const rename = useNotesStore((state) => state.rename);
    const trash = useNotesStore((state) => state.trash);
    const { show } = useToast();

    const showError = (error: unknown): void => {
        show({ useMarkup: false, title: message(error) });
    };

    const newNote = async (): Promise<void> => {
        openNote(await create(t("Untitled"), ""));
    };

    const renameNote = async (from: string, to: string): Promise<void> => {
        closeNoteIfOpen(from);
        await rename(from, to);
        openNote(to);
    };

    const trashNote = async (name: string): Promise<void> => {
        closeNoteIfOpen(name);
        const restore = await trash(name);
        show({
            useMarkup: false,
            title: t("“{{name}}” moved to Trash", { name }),
            buttonLabel: t("Undo"),
            onButtonClicked: () => {
                restore().then(openNote, showError);
            },
        });
    };

    return {
        newNote: () => newNote().catch(showError),
        renameNote: (from: string, to: string) =>
            renameNote(from, to).catch(showError),
        trashNote: (name: string) => trashNote(name).catch(showError),
    };
};

type WindowActionsProps = {
    preview: boolean;
    onPreviewChange: (preview: boolean) => void;
    onShowDialog: (dialog: Dialog) => void;
};

export const WindowActions = ({
    preview,
    onPreviewChange,
    onShowDialog,
}: WindowActionsProps) => {
    const { newNote, trashNote } = useNoteCommands();
    const openName = useOpenNoteName();

    return (
        <>
            <GSimpleAction name="new-note" onActivate={() => void newNote()} />
            <GSimpleAction
                name="rename-note"
                enabled={openName !== null}
                onActivate={() => {
                    if (openName !== null) {
                        onShowDialog({ kind: "rename", name: openName });
                    }
                }}
            />
            <GSimpleAction
                name="trash-note"
                enabled={openName !== null}
                onActivate={() => {
                    if (openName !== null) {
                        void trashNote(openName);
                    }
                }}
            />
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
