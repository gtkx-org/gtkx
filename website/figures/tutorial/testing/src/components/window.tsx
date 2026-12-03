import { ToastOverlay, ToastProvider, useToast } from "@gtkx/components";
import type * as Adw from "@gtkx/gi/adw";
import { useTranslation } from "@gtkx/i18n";
import { AdwApplicationWindow, AdwStatusPage } from "@gtkx/jsx/adw";
import { GtkButton } from "@gtkx/jsx/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { quit, useBindSetting, useSetting } from "@gtkx/react";
import { useEffect, useEffectEvent, useState } from "react";
import { type Dialog, Dialogs } from "../dialogs/dialogs.js";
import { navigationRef, Split } from "../navigation.js";
import { defaultFolder } from "../notes/files.js";
import { useNotesStore } from "../notes/notes-store.js";
import { NoteScreen } from "../screens/note-screen.js";
import { NotesScreen, NotesTitle } from "../screens/notes-screen.js";
import { schema } from "../settings.js";
import { FolderBoundary } from "./folder-boundary.js";
import { MainMenu } from "./main-menu.js";
import { NoteMenu, PreviewToggle } from "./note-menu.js";
import { WindowActions } from "./window-actions.js";

const NoteNavigation = () => {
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

    useEffect(
        () =>
            open(folder, {
                onSaveError: (name) => {
                    showSaveError(name);
                },
                onReplaced: (name) => {
                    showReplaced(name);
                },
                onReadError: (name) => {
                    showReadError(name);
                },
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

export const Window = () => {
    const { t } = useTranslation();
    const [applicationWindow, setApplicationWindow] =
        useState<Adw.ApplicationWindow | null>(null);
    const [dialog, setDialog] = useState<Dialog>({ kind: "none" });

    useBindSetting({
        schema,
        key: "window-width",
        object: applicationWindow,
        property: "defaultWidth",
    });
    useBindSetting({
        schema,
        key: "window-height",
        object: applicationWindow,
        property: "defaultHeight",
    });

    return (
        <ToastProvider>
            <AdwApplicationWindow
                ref={setApplicationWindow}
                title={t("Notes")}
                widthRequest={360}
                heightRequest={294}
                onCloseRequest={quit}
                actions={<WindowActions onShowDialog={setDialog} />}
            >
                <ToastOverlay>
                    <NoteNavigation />
                </ToastOverlay>
                <Dialogs
                    dialog={dialog}
                    onClose={() => setDialog({ kind: "none" })}
                />
            </AdwApplicationWindow>
        </ToastProvider>
    );
};
