import { ToastProvider, useToast } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import { useTranslation } from "@gtkx/i18n";
import {
    AdwApplicationWindow,
    AdwStatusPage,
    AdwToastOverlay,
} from "@gtkx/jsx/adw";
import { GtkButton } from "@gtkx/jsx/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { quit, useBindSetting, useSetting } from "@gtkx/react";
import {
    type RefObject,
    useEffect,
    useEffectEvent,
    useRef,
    useState,
} from "react";
import { navigationRef, openNoteName, Split } from "../navigation.js";
import { defaultFolder } from "../notes/files.js";
import { useNotesStore } from "../notes/notes-store.js";
import { COLOR_SCHEMES, schema } from "../settings.js";
import { type Dialog, Dialogs } from "./dialogs.js";
import { FolderBoundary } from "./folder-boundary.js";
import { MainMenu } from "./main-menu.js";
import { NoteMenu, PreviewToggle } from "./note-menu.js";
import { NoteScreen } from "./note-screen.js";
import { NotesScreen, NotesTitle } from "./notes-screen.js";
import { WindowActions } from "./window-actions.js";

const NoteNavigation = ({
    onOpenNameChange,
}: {
    onOpenNameChange: (name: string | null) => void;
}) => {
    const { t } = useTranslation();
    const { show } = useToast();
    const [folderSetting] = useSetting(schema, "folder");
    const open = useNotesStore((state) => state.open);
    const folder = folderSetting === "" ? defaultFolder() : folderSetting;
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
    const reportOpenName = () => onOpenNameChange(openNoteName());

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
            <NavigationContainer
                ref={navigationRef}
                onReady={reportOpenName}
                onStateChange={reportOpenName}
            >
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
                        component={NoteScreen}
                        options={({ route }) => ({
                            title: route.params.name,
                            headerEnd: (
                                <>
                                    <NoteMenu />
                                    <PreviewToggle />
                                </>
                            ),
                        })}
                    />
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
    const [window, setWindow] = useState<Adw.ApplicationWindow | null>(null);
    const [dialog, setDialog] = useState<Dialog>({ kind: "none" });
    const [openName, setOpenName] = useState<string | null>(null);

    useBindSetting({
        schema,
        key: "window-width",
        object: window,
        property: "defaultWidth",
    });
    useBindSetting({
        schema,
        key: "window-height",
        object: window,
        property: "defaultHeight",
    });

    return (
        <AdwApplicationWindow
            ref={setWindow}
            title={t("Notes")}
            widthRequest={360}
            heightRequest={294}
            onCloseRequest={() => quit()}
            actions={
                <WindowActions openName={openName} onShowDialog={setDialog} />
            }
        >
            <AdwToastOverlay ref={toastOverlayRef}>
                <NoteNavigation onOpenNameChange={setOpenName} />
            </AdwToastOverlay>
            <Dialogs
                dialog={dialog}
                onClose={() => setDialog({ kind: "none" })}
            />
        </AdwApplicationWindow>
    );
};

const Window = () => {
    const [colorScheme] = useSetting(schema, "color-scheme");
    const toastOverlayRef = useRef<Adw.ToastOverlay | null>(null);

    useEffect(() => {
        Adw.StyleManager.getDefault().setColorScheme(
            COLOR_SCHEMES[colorScheme].value,
        );
    }, [colorScheme]);

    return (
        <ToastProvider overlayRef={toastOverlayRef}>
            <NotesWindow toastOverlayRef={toastOverlayRef} />
        </ToastProvider>
    );
};

export { Window };
