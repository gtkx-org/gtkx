import { useTranslation } from "@gtkx/i18n";
import {
    AdwApplication,
    AdwApplicationWindow,
    AdwHeaderBar,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { quit } from "@gtkx/react";
import { useEffect } from "react";
import { FolderBoundary } from "./components/folder-boundary.js";
import { defaultFolder } from "./notes/files.js";
import { useNotesStore } from "./notes/notes-store.js";
import { NotesScreen } from "./screens/notes-screen.js";

export const App = () => {
    const { t } = useTranslation();
    const open = useNotesStore((state) => state.open);
    const folder = defaultFolder();

    useEffect(() => open(folder), [open, folder]);

    return (
        <AdwApplication>
            <AdwApplicationWindow
                title={t("Notes")}
                defaultWidth={360}
                defaultHeight={480}
                widthRequest={360}
                heightRequest={294}
                onCloseRequest={quit}
            >
                <FolderBoundary folder={folder}>
                    <AdwToolbarView top={<AdwHeaderBar />}>
                        <NotesScreen />
                    </AdwToolbarView>
                </FolderBoundary>
            </AdwApplicationWindow>
        </AdwApplication>
    );
};
