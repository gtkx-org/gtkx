import { useTranslation } from "@gtkx/i18n";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwStatusPage,
} from "@gtkx/jsx/adw";
import { NavigationContainer } from "@gtkx/navigation";
import { quit } from "@gtkx/react";
import { useEffect } from "react";
import { NoteScreen } from "./components/note-screen.js";
import { NotesScreen } from "./components/notes-screen.js";
import { Split } from "./navigation.js";
import { defaultFolder } from "./notes/files.js";
import { useNotesStore } from "./notes/notes-store.js";

function App() {
    const { t } = useTranslation();
    const open = useNotesStore((state) => state.open);

    useEffect(() => open(defaultFolder()), [open]);

    return (
        <AdwApplication>
            <AdwApplicationWindow
                title={t("Notes")}
                defaultWidth={720}
                defaultHeight={480}
                widthRequest={360}
                heightRequest={294}
                onCloseRequest={() => quit()}
            >
                <NavigationContainer>
                    <Split.Navigator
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
                            component={NoteScreen}
                            options={({ route }) => ({
                                title: route.params.name,
                            })}
                        />
                    </Split.Navigator>
                </NavigationContainer>
            </AdwApplicationWindow>
        </AdwApplication>
    );
}

export { App };
