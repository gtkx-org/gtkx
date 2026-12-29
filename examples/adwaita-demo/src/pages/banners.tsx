import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBanner,
    AdwClamp,
    AdwEntryRow,
    AdwHeaderBar,
    AdwPreferencesGroup,
    AdwStatusPage,
    AdwSwitchRow,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkCenterBox, GtkSwitch } from "@gtkx/jsx/gtk";
import { useState } from "react";
import { useDemo } from "../context.js";

type BannerState = ReturnType<typeof useBannerState>;

const useBannerState = () => {
    const [revealed, setRevealed] = useState(true);
    const [title, setTitle] = useState("Metered connection — updates paused");
    const [buttonLabel, setButtonLabel] = useState("_Network Settings");
    const [hasButton, setHasButton] = useState(true);
    const [suggested, setSuggested] = useState(false);

    return {
        revealed,
        setRevealed,
        title,
        setTitle,
        buttonLabel,
        setButtonLabel,
        hasButton,
        setHasButton,
        suggested,
        setSuggested,
    };
};

const BannerPreferences = ({ banner }: { banner: BannerState }) => (
    <AdwPreferencesGroup>
        <AdwSwitchRow
            title="Show Banner"
            active={banner.revealed}
            onNotifyActive={(value) => banner.setRevealed(value ?? false)}
        />
        <AdwEntryRow
            title="Title"
            useUnderline
            text={banner.title}
            onNotifyText={(value) => banner.setTitle(value ?? "")}
            inputHints={Gtk.InputHints.SPELLCHECK | Gtk.InputHints.WORD_COMPLETION | Gtk.InputHints.UPPERCASE_SENTENCES}
        />
        <AdwEntryRow
            title="Button"
            useUnderline
            text={banner.buttonLabel}
            onNotifyText={(value) => banner.setButtonLabel(value ?? "")}
            editable={banner.hasButton}
            inputHints={Gtk.InputHints.SPELLCHECK | Gtk.InputHints.WORD_COMPLETION | Gtk.InputHints.UPPERCASE_WORDS}
            suffix={
                <GtkSwitch
                    accessibleLabel="Show banner button"
                    valign={Gtk.Align.CENTER}
                    active={banner.hasButton}
                    onNotifyActive={(value) => banner.setHasButton(value ?? false)}
                />
            }
        />
        <AdwSwitchRow
            title="Suggested Style"
            sensitive={banner.hasButton}
            active={banner.suggested}
            onNotifyActive={(value) => banner.setSuggested(value ?? false)}
        />
    </AdwPreferencesGroup>
);

const BannersPage = () => {
    const { notify } = useDemo();
    const banner = useBannerState();
    const { revealed, setRevealed, title, buttonLabel, hasButton, suggested } = banner;

    return (
        <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
            <GtkCenterBox
                orientation={Gtk.Orientation.VERTICAL}
                vexpand
                startWidget={
                    <AdwBanner
                        title={title}
                        revealed={revealed}
                        onNotifyRevealed={(value) => setRevealed(value ?? false)}
                        buttonLabel={hasButton ? buttonLabel : ""}
                        buttonStyle={suggested ? Adw.BannerButtonStyle.SUGGESTED : Adw.BannerButtonStyle.DEFAULT}
                        onButtonClicked={() => notify("Banner action triggered")}
                    />
                }
                centerWidget={
                    <AdwStatusPage
                        iconName="widget-banner-symbolic"
                        title="Banner"
                        description="A bar with contextual information"
                    >
                        <AdwClamp maximumSize={400} tighteningThreshold={300}>
                            <BannerPreferences banner={banner} />
                        </AdwClamp>
                    </AdwStatusPage>
                }
            />
        </AdwToolbarView>
    );
};

export { BannersPage };
