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
import { NotesScreen } from "./components/notes-screen.js";
import { defaultFolder } from "./notes/files.js";
import { useNotesStore } from "./notes/notes-store.js";

function App() {
    const { t } = useTranslation();
    const open = useNotesStore((state) => state.open);
    const folder = defaultFolder();

    useEffect(() => open(folder), [open, folder]);

    return (
        <AdwApplication>
            <AdwApplicationWindow
                title={t("Notes")}
                widthRequest={360}
                heightRequest={294}
                onCloseRequest={() => quit()}
            >
                <FolderBoundary folder={folder}>
                    <AdwToolbarView top={<AdwHeaderBar />}>
                        <NotesScreen />
                    </AdwToolbarView>
                </FolderBoundary>
            </AdwApplicationWindow>
        </AdwApplication>
    );
}

export { App };
