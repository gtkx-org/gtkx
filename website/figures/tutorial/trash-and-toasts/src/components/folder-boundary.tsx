import { useTranslation } from "@gtkx/i18n";
import {
    AdwHeaderBar,
    AdwSpinner,
    AdwStatusPage,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { type ReactNode, Suspense } from "react";
import {
    ErrorBoundary,
    type FallbackProps,
    getErrorMessage,
} from "react-error-boundary";
import { useNotesStore } from "../notes/notes-store.js";

const FolderLoading = () => (
    <AdwToolbarView top={<AdwHeaderBar />}>
        <AdwSpinner />
    </AdwToolbarView>
);

const FolderError = ({ error }: FallbackProps) => {
    const { t } = useTranslation();

    return (
        <AdwToolbarView top={<AdwHeaderBar />}>
            <AdwStatusPage
                iconName="folder-symbolic"
                title={t("Can’t Open Folder")}
            >
                <GtkLabel
                    label={getErrorMessage(error) ?? ""}
                    wrap
                    selectable
                    cssClasses={["dimmed"]}
                />
            </AdwStatusPage>
        </AdwToolbarView>
    );
};

const FolderBoundary = ({
    folder,
    children,
}: {
    folder: string;
    children: ReactNode;
}) => {
    const isOpen = useNotesStore((state) => state.folder?.path === folder);

    if (!isOpen) {
        return <FolderLoading />;
    }

    return (
        <ErrorBoundary FallbackComponent={FolderError}>
            <Suspense fallback={<FolderLoading />}>{children}</Suspense>
        </ErrorBoundary>
    );
};

export { FolderBoundary };
