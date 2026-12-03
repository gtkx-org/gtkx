import { ToastOverlay, ToastProvider, useToast } from "@gtkx/components";
import { useTranslation } from "@gtkx/i18n";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwStatusPage,
} from "@gtkx/jsx/adw";
import { GtkToggleButton } from "@gtkx/jsx/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import { useEffect, useEffectEvent, useState } from "react";
import { FolderBoundary } from "./components/folder-boundary.js";
import { Split } from "./navigation.js";
import { defaultFolder } from "./notes/files.js";
import { useNotesStore } from "./notes/notes-store.js";
import { NoteScreen } from "./screens/note-screen.js";
import { NotesScreen } from "./screens/notes-screen.js";

const NoteNavigation = () => {
    const { t } = useTranslation();
    const { show } = useToast();
    const open = useNotesStore((state) => state.open);
    const folder = defaultFolder();
    const [preview, setPreview] = useState(false);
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
            <NavigationContainer>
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
                        options={{ title: t("Notes") }}
                    />
                    <Split.Screen
                        name="Note"
                        options={({ route }) => ({
                            title: route.params.name,
                            headerEnd: (
                                <GtkToggleButton
                                    iconName="view-reveal-symbolic"
                                    tooltipText={t("Preview")}
                                    active={preview}
                                    onNotifyActive={setPreview}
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

export const App = () => {
    const { t } = useTranslation();

    return (
        <AdwApplication>
            <AdwApplicationWindow
                title={t("Notes")}
                defaultWidth={720}
                defaultHeight={480}
                widthRequest={360}
                heightRequest={294}
                onCloseRequest={quit}
            >
                <ToastProvider>
                    <ToastOverlay>
                        <NoteNavigation />
                    </ToastOverlay>
                </ToastProvider>
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
