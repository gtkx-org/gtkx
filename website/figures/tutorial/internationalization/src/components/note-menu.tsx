import { useTranslation } from "@gtkx/i18n";
import { GMenu } from "@gtkx/jsx/gio";
import { GtkMenuButton, GtkToggleButton } from "@gtkx/jsx/gtk";

export const PreviewToggle = () => {
    const { t } = useTranslation();

    return (
        <GtkToggleButton
            iconName="view-reveal-symbolic"
            tooltipText={t("Preview (Ctrl+Shift+P)")}
            actionName="win.preview"
        />
    );
};

export const NoteMenu = () => {
    const { t } = useTranslation();

    return (
        <GtkMenuButton
            iconName="view-more-symbolic"
            tooltipText={t("Note Menu")}
            menuModel={
                <GMenu
                    items={[
                        {
                            section: [
                                {
                                    label: t("Rename…"),
                                    action: "win.rename-note",
                                },
                                {
                                    label: t("Move to Trash"),
                                    action: "win.trash-note",
                                },
                            ],
                        },
                    ]}
                />
            }
        />
    );
};
