import * as Adw from "@gtkx/gi/adw";
import {
    AdwAlertDialog,
    AdwApplicationWindow,
    AdwHeaderBar,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { type ReactNode, useState, useTransition } from "react";

export const EditorWindow = ({
    isModified,
    onSave,
    onClose,
    children,
}: {
    isModified: boolean;
    onSave: () => Promise<boolean>;
    onClose: () => void;
    children: ReactNode;
}) => {
    const [isAsking, setIsAsking] = useState(false);
    const [isSaving, startSaving] = useTransition();

    const answer = async (response: string) => {
        if (response === "cancel") return;
        if (response === "save" && !(await onSave())) return;
        onClose();
    };

    return (
        <AdwApplicationWindow
            title="Shopping"
            defaultWidth={480}
            defaultHeight={360}
            onCloseRequest={() => {
                if (isModified) setIsAsking(true);
                else onClose();
                return true;
            }}
        >
            <AdwToolbarView sensitive={!isSaving} top={<AdwHeaderBar />}>
                {children}
            </AdwToolbarView>
            {isAsking && (
                <AdwAlertDialog
                    heading="Save Changes?"
                    body="Changes that are not saved will be lost."
                    defaultResponse="save"
                    closeResponse="cancel"
                    responses={[
                        { id: "cancel", label: "Cancel" },
                        {
                            id: "discard",
                            label: "Discard",
                            appearance: Adw.ResponseAppearance.DESTRUCTIVE,
                        },
                        {
                            id: "save",
                            label: "Save",
                            appearance: Adw.ResponseAppearance.SUGGESTED,
                        },
                    ]}
                    onResponse={(response) => {
                        setIsAsking(false);
                        startSaving(() => answer(response));
                    }}
                />
            )}
        </AdwApplicationWindow>
    );
};
