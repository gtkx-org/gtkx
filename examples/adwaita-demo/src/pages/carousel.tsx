import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwCarousel,
    AdwCarouselIndicatorDots,
    AdwCarouselIndicatorLines,
    AdwClamp,
    AdwComboRow,
    AdwHeaderBar,
    AdwPreferencesGroup,
    AdwStatusPage,
    AdwSwitchRow,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkSizeGroup, GtkStack, GtkStackPage, GtkStringList } from "@gtkx/jsx/gtk";
import { type ReactNode, type Ref, useState } from "react";

type CarouselSettings = ReturnType<typeof useCarouselSettings>;

type CarouselIndicatorsProps = {
    ref: Ref<Gtk.Stack>;
    carousel: Adw.Carousel | null;
    settings: CarouselSettings;
};

const ORIENTATIONS = [Gtk.Orientation.HORIZONTAL, Gtk.Orientation.VERTICAL];

const useCarouselSettings = () => {
    const [orientation, setOrientation] = useState(Gtk.Orientation.HORIZONTAL);
    const [indicators, setIndicators] = useState(0);
    const [scrollWheel, setScrollWheel] = useState(true);
    const [longSwipes, setLongSwipes] = useState(false);

    return {
        orientation,
        setOrientation,
        indicators,
        setIndicators,
        scrollWheel,
        setScrollWheel,
        longSwipes,
        setLongSwipes,
    };
};

const CarouselPreferences = ({ settings }: { settings: CarouselSettings }) => (
    <AdwClamp
        marginBottom={32}
        marginStart={12}
        marginEnd={12}
        maximumSize={400}
        tighteningThreshold={300}
        valign={Gtk.Align.CENTER}
    >
        <AdwPreferencesGroup>
            <AdwComboRow
                title="Orientation"
                model={<GtkStringList strings={["Horizontal", "Vertical"]} />}
                selected={settings.orientation}
                onNotifySelected={(selected) => {
                    const next = ORIENTATIONS[selected];

                    if (next !== undefined) {
                        settings.setOrientation(next);
                    }
                }}
            />
            <AdwComboRow
                title="Page Indicators"
                model={<GtkStringList strings={["Dots", "Lines"]} />}
                selected={settings.indicators}
                onNotifySelected={(value) => settings.setIndicators(value ?? 0)}
            />
            <AdwSwitchRow
                title="Scroll Wheel"
                active={settings.scrollWheel}
                onNotifyActive={(value) => settings.setScrollWheel(value === true)}
            />
            <AdwSwitchRow
                title="Long Swipes"
                active={settings.longSwipes}
                onNotifyActive={(value) => settings.setLongSwipes(value === true)}
            />
        </AdwPreferencesGroup>
    </AdwClamp>
);

const ReturnPage = ({ carousel }: { carousel: Adw.Carousel | null }) => (
    <AdwStatusPage title="Another Page" hexpand>
        <GtkButton
            label="_Return to the First Page"
            canShrink
            useUnderline
            halign={Gtk.Align.CENTER}
            cssClasses={["suggested-action", "pill"]}
            onClicked={() => {
                if (carousel) {
                    carousel.scrollTo(carousel.getNthPage(0), true);
                }
            }}
        />
    </AdwStatusPage>
);

const CarouselIndicators = ({ ref, carousel, settings }: CarouselIndicatorsProps) => (
    <GtkStack
        ref={ref}
        vhomogeneous={false}
        marginTop={6}
        marginBottom={6}
        marginStart={6}
        marginEnd={6}
        visibleChildName={settings.indicators === 0 ? "dots" : "lines"}
    >
        <GtkStackPage name="dots">
            <AdwCarouselIndicatorDots carousel={carousel ?? undefined} orientation={settings.orientation} />
        </GtkStackPage>
        <GtkStackPage name="lines">
            <AdwCarouselIndicatorLines carousel={carousel ?? undefined} orientation={settings.orientation} />
        </GtkStackPage>
    </GtkStack>
);

const CarouselPage = (): ReactNode => {
    const [carousel, setCarousel] = useState<Adw.Carousel | null>(null);
    const [emptyBox, setEmptyBox] = useState<Gtk.Box | null>(null);
    const [indicatorsStack, setIndicatorsStack] = useState<Gtk.Stack | null>(null);
    const settings = useCarouselSettings();
    const { orientation, scrollWheel, longSwipes } = settings;

    return (
        <>
            <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
                <GtkBox
                    orientation={
                        orientation === Gtk.Orientation.HORIZONTAL
                            ? Gtk.Orientation.VERTICAL
                            : Gtk.Orientation.HORIZONTAL
                    }
                >
                    <GtkBox ref={setEmptyBox} />
                    <AdwCarousel
                        ref={setCarousel}
                        hexpand
                        vexpand
                        orientation={orientation}
                        allowScrollWheel={scrollWheel}
                        allowLongSwipes={longSwipes}
                    >
                        <AdwStatusPage
                            iconName="widget-carousel-symbolic"
                            title="Carousel"
                            description="A widget for paginated scrolling"
                            vexpand
                        />
                        <CarouselPreferences settings={settings} />
                        <ReturnPage carousel={carousel} />
                    </AdwCarousel>
                    <CarouselIndicators ref={setIndicatorsStack} carousel={carousel} settings={settings} />
                </GtkBox>
            </AdwToolbarView>
            <GtkSizeGroup
                mode={Gtk.SizeGroupMode.BOTH}
                widgets={[emptyBox, indicatorsStack].filter((widget) => widget !== null)}
            />
        </>
    );
};

export { CarouselPage };
