import { ToastProvider, useToast } from "@gtkx/components";
import type * as Adw from "@gtkx/gi/adw";
import { useTranslation } from "@gtkx/i18n";
import {
    AdwApplicationWindow,
    AdwStatusPage,
    AdwToastOverlay,
} from "@gtkx/jsx/adw";
import { GtkButton, GtkToggleButton } from "@gtkx/jsx/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import {
    type RefObject,
    useEffect,
    useEffectEvent,
    useRef,
    useState,
} from "react";
import { navigationRef, Split } from "../navigation.js";
import { defaultFolder } from "../notes/files.js";
import { useNotesStore } from "../notes/notes-store.js";
import { type Dialog, Dialogs } from "./dialogs.js";
import { FolderBoundary } from "./folder-boundary.js";
import { MainMenu } from "./main-menu.js";
import { NoteScreen } from "./note-screen.js";
import { NotesScreen, NotesTitle } from "./notes-screen.js";
import { WindowActions } from "./window-actions.js";

const NoteNavigation = ({ preview }: { preview: boolean }) => {
    const { t } = useTranslation();
    const { show } = useToast();
    const open = useNotesStore((state) => state.open);
    const folder = defaultFolder();
    const showSaveError = useEffectEvent((name: string) => {
        show({
            useMarkup: false,
            title: t("Couldn’t save “{{name}}”", { name }),
            timeout: 0,
        });
    });
    const showReplaced = useEffectEvent((name: string) => {
        show({
            useMarkup: false,
            title: t(
                "Another program replaced your unsaved edits to “{{name}}”",
                { name },
            ),
            timeout: 0,
        });
    });
    const showReadError = useEffectEvent((name: string) => {
        show({
            useMarkup: false,
            title: t("Couldn’t read “{{name}}”", { name }),
            timeout: 0,
        });
    });

    useEffect(
        () =>
            open(folder, {
                onSaveError: (name) => showSaveError(name),
                onReplaced: (name) => showReplaced(name),
                onReadError: (name) => showReadError(name),
            }),
        [open, folder],
    );

    return (
        <FolderBoundary folder={folder}>
            <NavigationContainer ref={navigationRef}>
                <Split.Navigator
                    collapseCondition="max-width: 500sp"
                    sidebarWidthFraction={0.3}
                    minSidebarWidth={220}
                    maxSidebarWidth={320}
                    contentPlaceholder={
                        <AdwStatusPage
                            iconName="document-edit-symbolic"
                            title={t("No Note Selected")}
                        />
                    }
                >
                    <Split.Screen
                        name="Notes"
                        component={NotesScreen}
                        options={{
                            title: t("Notes"),
                            headerTitle: <NotesTitle />,
                            headerStart: (
                                <GtkButton
                                    iconName="document-new-symbolic"
                                    tooltipText={t("New Note (Ctrl+N)")}
                                    actionName="win.new-note"
                                />
                            ),
                            headerEnd: <MainMenu />,
                        }}
                    />
                    <Split.Screen
                        name="Note"
                        options={({ route }) => ({
                            title: route.params.name,
                            headerEnd: (
                                <GtkToggleButton
                                    iconName="view-reveal-symbolic"
                                    tooltipText={t("Preview (Ctrl+Shift+P)")}
                                    actionName="win.preview"
                                />
                            ),
                        })}
                    >
                        {(props) => <NoteScreen {...props} preview={preview} />}
                    </Split.Screen>
                </Split.Navigator>
            </NavigationContainer>
        </FolderBoundary>
    );
};

const NotesWindow = ({
    toastOverlayRef,
}: {
    toastOverlayRef: RefObject<Adw.ToastOverlay | null>;
}) => {
    const { t } = useTranslation();
    const [dialog, setDialog] = useState<Dialog>({ kind: "none" });
    const [preview, setPreview] = useState(false);

    return (
        <AdwApplicationWindow
            title={t("Notes")}
            defaultWidth={720}
            defaultHeight={480}
            widthRequest={360}
            heightRequest={294}
            onCloseRequest={() => quit()}
            actions={
                <WindowActions
                    preview={preview}
                    onPreviewChange={setPreview}
                    onShowDialog={setDialog}
                />
            }
        >
            <AdwToastOverlay ref={toastOverlayRef}>
                <NoteNavigation preview={preview} />
            </AdwToastOverlay>
            <Dialogs
                dialog={dialog}
                onClose={() => setDialog({ kind: "none" })}
            />
        </AdwApplicationWindow>
    );
};

const Window = () => {
    const toastOverlayRef = useRef<Adw.ToastOverlay | null>(null);

    return (
        <ToastProvider overlayRef={toastOverlayRef}>
            <NotesWindow toastOverlayRef={toastOverlayRef} />
        </ToastProvider>
    );
};

export { Window };
