import * as Adw from "@gtkx/gi/adw";
import type * as Gio from "@gtkx/gi/gio";
import { AdwAlertDialog, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { SettingsProvider } from "@gtkx/react";
import { useState } from "react";
import schema from "../../data/com.example.Notes.gschema.xml";
import { DarkStyleRow } from "../components/dark-style-row.js";

export const AppearanceDialog = ({ onClose }: { onClose: () => void }) => {
    const [settings, setSettings] = useState<Gio.Settings | null>(null);

    return (
        <AdwAlertDialog
            heading="Appearance"
            closeResponse="cancel"
            defaultResponse="save"
            responses={[
                { id: "cancel", label: "Cancel" },
                {
                    id: "save",
                    label: "Save",
                    appearance: Adw.ResponseAppearance.SUGGESTED,
                },
            ]}
            onResponse={(id) => {
                if (id === "save") settings?.apply();
            }}
            onClosed={onClose}
        >
            <SettingsProvider
                schema={schema}
                ref={(instance) => {
                    instance?.delay();
                    setSettings(instance);
                }}
            >
                <AdwPreferencesGroup>
                    <DarkStyleRow />
                </AdwPreferencesGroup>
            </SettingsProvider>
        </AdwAlertDialog>
    );
};
