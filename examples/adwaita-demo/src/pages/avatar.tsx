import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import {
    AdwActionRow,
    AdwAvatar,
    AdwClamp,
    AdwEntryRow,
    AdwHeaderBar,
    AdwPreferencesGroup,
    AdwSpinRow,
    AdwSwitchRow,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkButton, GtkImage, GtkLabel, GtkListBox, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { useParentWindow } from "@gtkx/react";
import { type Ref, useEffect, useState } from "react";
import { useDemo } from "../context.js";

type AvatarSettings = ReturnType<typeof useAvatarSettings>;
type AvatarImage = ReturnType<typeof useAvatarImage>;
type AvatarPreviewProps = { ref: Ref<Adw.Avatar>; settings: AvatarSettings; image: Gdk.Texture | null };

const firstNames = [
    "Adam",
    "Adrian",
    "Anna",
    "Charlotte",
    "Frédérique",
    "Ilaria",
    "Jakub",
    "Jennyfer",
    "Julia",
    "Justin",
    "Mario",
    "Miriam",
    "Mohamed",
    "Nourimane",
    "Owen",
    "Peter",
    "Petra",
    "Rachid",
    "Rebecca",
    "Sarah",
    "Thibault",
    "Wolfgang",
];

const lastNames = [
    "Bailey",
    "Berat",
    "Chen",
    "Farquharson",
    "Ferber",
    "Franco",
    "Galinier",
    "Han",
    "Lawrence",
    "Lepied",
    "Lopez",
    "Mariotti",
    "Rossi",
    "Urasawa",
    "Zwickelman",
];

const randomName = () =>
    `${firstNames[Math.floor(Math.random() * firstNames.length)] ?? "Anna"} ${lastNames[Math.floor(Math.random() * lastNames.length)] ?? "Chen"}`;

const isCancellation = (error: unknown) =>
    Gtk.DialogError.isDismissal(error) ||
    (error instanceof Gio.IOErrorEnum && error.code === Gio.IOErrorEnum.CANCELLED);

const failureMessage = (action: string, error: unknown) =>
    `Unable to ${action} avatar: ${error instanceof Error ? error.message : String(error)}`;

const exportAvatar = (avatar: Adw.Avatar, file: Gio.File, notify: (title: string) => void) => {
    const path = file.getPath();

    if (!path) {
        notify("Choose a local file to save the avatar.");

        return;
    }

    if (!avatar.drawToTexture(avatar.getScaleFactor()).saveToPng(path)) {
        notify("Unable to save the avatar.");
    }
};

const useAvatarSettings = () => {
    const [text, setText] = useState(randomName);
    const [initials, setInitials] = useState(true);
    const [size, setSize] = useState(128);

    return { text, setText, initials, setInitials, size, setSize };
};

const useAvatarImage = (avatar: Adw.Avatar | null) => {
    const window = useParentWindow();
    const { notify } = useDemo();
    const [image, setImage] = useState<Gdk.Texture | null>(null);
    const [filename, setFilename] = useState("(None)");
    const [cancellable] = useState(() => new Gio.Cancellable());
    useEffect(() => () => cancellable.cancel(), [cancellable]);

    const openImage = async () => {
        const dialog = Gtk.FileDialog.new();
        dialog.setTitle("Select an Avatar");

        try {
            const file = await dialog.open(window, cancellable);

            if (cancellable.isCancelled()) {
                return;
            }

            const texture = Gdk.Texture.newFromFile(file);
            const info = file.queryInfo("standard::display-name", Gio.FileQueryInfoFlags.NONE, cancellable);
            setImage(texture);
            setFilename(info.getDisplayName());
        } catch (error) {
            if (!isCancellation(error)) {
                notify(failureMessage("open", error));
            }
        }
    };

    const saveImage = async () => {
        const dialog = Gtk.FileDialog.new();
        dialog.setTitle("Save Avatar");
        dialog.setInitialName("avatar.png");

        try {
            const file = await dialog.save(window, cancellable);

            if (!cancellable.isCancelled() && avatar) {
                exportAvatar(avatar, file, notify);
            }
        } catch (error) {
            if (!isCancellation(error)) {
                notify(failureMessage("save", error));
            }
        }
    };

    const removeImage = () => {
        setImage(null);
        setFilename("(None)");
    };

    return { image, filename, openImage, saveImage, removeImage };
};

const AvatarPreview = ({ ref, settings, image }: AvatarPreviewProps) => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <AdwAvatar
            ref={ref}
            valign={Gtk.Align.CENTER}
            size={settings.size}
            showInitials={settings.initials}
            text={settings.text}
            customImage={image}
            marginBottom={36}
        />
        <GtkLabel
            label="Avatar"
            wrap
            wrapMode={Pango.WrapMode.WORD_CHAR}
            justify={Gtk.Justification.CENTER}
            cssClasses={["title", "title-1"]}
        />
        <GtkLabel
            label="A user avatar with generated fallback"
            justify={Gtk.Justification.CENTER}
            wrap
            cssClasses={["body", "description"]}
        />
    </GtkBox>
);

const FileRow = ({ file }: { file: AvatarImage }) => (
    <AdwActionRow
        title="File"
        suffix={
            <>
                <GtkButton
                    valign={Gtk.Align.CENTER}
                    accessibleLabel="Select an Avatar"
                    onClicked={() => {
                        void file.openImage();
                    }}
                >
                    <GtkBox spacing={6}>
                        <GtkImage iconName="document-open-symbolic" />
                        <GtkLabel label={file.filename} ellipsize={Pango.EllipsizeMode.MIDDLE} />
                    </GtkBox>
                </GtkButton>
                <GtkButton
                    valign={Gtk.Align.CENTER}
                    iconName="user-trash-symbolic"
                    accessibleLabel="Remove avatar image"
                    sensitive={file.image !== null}
                    cssClasses={["flat"]}
                    onClicked={file.removeImage}
                />
            </>
        }
    />
);

const AvatarPreferences = ({ settings, file }: { settings: AvatarSettings; file: AvatarImage }) => (
    <AdwPreferencesGroup>
        <AdwEntryRow
            title="Text"
            text={settings.text}
            onChanged={(entry) => settings.setText(entry.getText())}
            inputPurpose={Gtk.InputPurpose.NAME}
            inputHints={Gtk.InputHints.NO_SPELLCHECK | Gtk.InputHints.UPPERCASE_WORDS}
        />
        <AdwSwitchRow
            title="Show Initials"
            active={settings.initials}
            onNotifyActive={(value) => settings.setInitials(value ?? false)}
        />
        <FileRow file={file} />
        <AdwSpinRow
            title="Size"
            numeric
            value={settings.size}
            onNotifyValue={(value) => settings.setSize(value ?? 128)}
            adjustment={<GtkAdjustment lower={24} upper={320} value={128} pageIncrement={8} stepIncrement={8} />}
        />
        <AdwActionRow
            title="Export to File"
            suffix={
                <>
                    <GtkButton
                        valign={Gtk.Align.CENTER}
                        iconName="document-save-symbolic"
                        accessibleLabel="Save Avatar"
                        cssClasses={["flat"]}
                        onClicked={() => {
                            void file.saveImage();
                        }}
                    />
                </>
            }
        />
    </AdwPreferencesGroup>
);

const ContactsList = () => {
    const [contacts] = useState(() => Array.from({ length: 30 }, (_, id) => ({ id, name: randomName() })));

    return (
        <GtkListBox selectionMode={Gtk.SelectionMode.NONE} cssClasses={["boxed-list"]}>
            {contacts.map((contact) => (
                <AdwActionRow
                    key={contact.id}
                    title={contact.name}
                    prefix={<AdwAvatar size={40} text={contact.name} showInitials marginTop={12} marginBottom={12} />}
                />
            ))}
        </GtkListBox>
    );
};

const AvatarPage = () => {
    const [avatar, setAvatar] = useState<Adw.Avatar | null>(null);
    const settings = useAvatarSettings();
    const file = useAvatarImage(avatar);

    return (
        <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
            <GtkScrolledWindow hscrollbarPolicy={Gtk.PolicyType.NEVER}>
                <GtkBox orientation={Gtk.Orientation.VERTICAL} valign={Gtk.Align.START} cssClasses={["avatar-page"]}>
                    <AvatarPreview ref={setAvatar} settings={settings} image={file.image} />
                    <AdwClamp maximumSize={400} tighteningThreshold={300}>
                        <GtkBox valign={Gtk.Align.CENTER} orientation={Gtk.Orientation.VERTICAL} spacing={12}>
                            <AvatarPreferences settings={settings} file={file} />
                            <ContactsList />
                        </GtkBox>
                    </AdwClamp>
                </GtkBox>
            </GtkScrolledWindow>
        </AdwToolbarView>
    );
};

export { AvatarPage };
