import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwAlertDialog,
    AdwApplicationWindow,
    AdwHeaderBar,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import {
    type ReactNode,
    useEffect,
    useRef,
    useState,
    useTransition,
} from "react";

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
    const window = useRef<Adw.ApplicationWindow>(null);
    const focused = useRef<Gtk.Widget | null>(null);

    useEffect(() => {
        if (isSaving) return;
        const widget = focused.current;
        if (widget instanceof Gtk.Text) widget.grabFocusWithoutSelecting();
        else widget?.grabFocus();
    }, [isSaving]);

    const answer = async (response: string) => {
        if (response === "save" && !(await onSave())) return;
        onClose();
    };

    return (
        <AdwApplicationWindow
            ref={window}
            title="Shopping"
            defaultWidth={480}
            defaultHeight={360}
            onCloseRequest={() => {
                if (!isModified) {
                    onClose();
                } else if (!isAsking) {
                    focused.current = window.current?.getFocus() ?? null;
                    setIsAsking(true);
                }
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
                        if (response !== "cancel") {
                            startSaving(() => answer(response));
                        }
                    }}
                />
            )}
        </AdwApplicationWindow>
    );
};
