import * as Adw from "@gtkx/gi/adw";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBin,
    AdwClamp,
    AdwComboRow,
    AdwHeaderBar,
    AdwInlineViewSwitcher,
    AdwPreferencesGroup,
    AdwSpinRow,
    AdwSpringAnimation,
    AdwSwitchRow,
    AdwTimedAnimation,
    AdwToolbarView,
    AdwViewStack,
    AdwViewStackPage,
} from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkButton, GtkCustomLayout, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { type Ref, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

type NumberRowProps = {
    title: string;
    value: number;
    lower: number;
    upper: number;
    step?: number;
    page?: number;
    digits?: number;
    onChange: (value: number) => void;
};

type TimedSettings = ReturnType<typeof useTimedSettings>;
type SpringSettings = ReturnType<typeof useSpringSettings>;
type Playback = ReturnType<typeof usePlayback>;

type SampleAnimationsProps = {
    sample: Adw.Bin;
    target: Adw.CallbackAnimationTarget;
    playback: Playback;
    timed: TimedSettings;
    spring: SpringSettings;
};

type AnimationPreferencesProps = {
    kind: string;
    timed: TimedSettings;
    spring: SpringSettings;
    onKindChange: (kind: string) => void;
};

const easingLabels = [
    "Linear",
    "Ease-in (Quadratic)",
    "Ease-out (Quadratic)",
    "Ease-in-out (Quadratic)",
    "Ease-in (Cubic)",
    "Ease-out (Cubic)",
    "Ease-in-out (Cubic)",
    "Ease-in (Quartic)",
    "Ease-out (Quartic)",
    "Ease-in-out (Quartic)",
    "Ease-in (Quintic)",
    "Ease-out (Quintic)",
    "Ease-in-out (Quintic)",
    "Ease-in (Sine)",
    "Ease-out (Sine)",
    "Ease-in-out (Sine)",
    "Ease-in (Exponential)",
    "Ease-out (Exponential)",
    "Ease-in-out (Exponential)",
    "Ease-in (Circular)",
    "Ease-out (Circular)",
    "Ease-in-out (Circular)",
    "Ease-in (Elastic)",
    "Ease-out (Elastic)",
    "Ease-in-out (Elastic)",
    "Ease-in (Back)",
    "Ease-out (Back)",
    "Ease-in-out (Back)",
    "Ease-in (Bounce)",
    "Ease-out (Bounce)",
    "Ease-in-out (Bounce)",
    "Ease",
    "Ease-in",
    "Ease-out",
    "Ease-in-out",
];

const NumberRow = ({ title, value, lower, upper, step = 1, page = 10, digits = 0, onChange }: NumberRowProps) => (
    <AdwSpinRow
        title={title}
        numeric
        digits={digits}
        value={value}
        onNotifyValue={(next) => {
            if (next !== null) {
                onChange(next);
            }
        }}
        adjustment={
            <GtkAdjustment value={value} lower={lower} upper={upper} stepIncrement={step} pageIncrement={page} />
        }
    />
);

const useTimedSettings = () => {
    const [easing, setEasing] = useState<Adw.Easing>(Adw.Easing.EASE_IN_OUT_CUBIC);
    const [duration, setDuration] = useState(500);
    const [repeatCount, setRepeatCount] = useState(1);
    const [reverse, setReverse] = useState(false);
    const [alternate, setAlternate] = useState(false);

    return {
        easing,
        setEasing,
        duration,
        setDuration,
        repeatCount,
        setRepeatCount,
        reverse,
        setReverse,
        alternate,
        setAlternate,
    };
};

const useSpringSettings = () => {
    const [velocity, setVelocity] = useState(0);
    const [damping, setDamping] = useState(10);
    const [mass, setMass] = useState(1);
    const [stiffness, setStiffness] = useState(100);
    const [epsilon, setEpsilon] = useState(0.001);
    const [clamp, setClamp] = useState(false);

    return {
        velocity,
        setVelocity,
        damping,
        setDamping,
        mass,
        setMass,
        stiffness,
        setStiffness,
        epsilon,
        setEpsilon,
        clamp,
        setClamp,
    };
};

const useAnimationSample = () => {
    const [sample, setSample] = useState<Adw.Bin | null>(null);
    const [target, setTarget] = useState<Adw.CallbackAnimationTarget | null>(null);
    const progress = useRef(0);

    const attachSample = useCallback((widget: Adw.Bin | null) => {
        setSample(widget);

        setTarget(
            widget === null
                ? null
                : Adw.CallbackAnimationTarget.new((value) => {
                      progress.current = value;
                      widget.queueAllocate();
                  }),
        );
    }, []);

    return { sample, target, progress, attachSample };
};

const usePlayback = (kind: string) => {
    const [timedState, setTimedState] = useState(Adw.AnimationState.IDLE);
    const [springState, setSpringState] = useState(Adw.AnimationState.IDLE);
    const timed = useRef<Adw.TimedAnimation | null>(null);
    const spring = useRef<Adw.SpringAnimation | null>(null);

    useEffect(
        () => () => {
            timed.current?.pause();
            spring.current?.pause();
        },
        [],
    );

    const reset = () => {
        timed.current?.reset();
        spring.current?.reset();
    };

    const skip = () => {
        timed.current?.skip();
        spring.current?.skip();
    };

    const playing = timedState === Adw.AnimationState.PLAYING || springState === Adw.AnimationState.PLAYING;

    const playPause = () => {
        const animation = kind === "Timed" ? timed.current : spring.current;

        if (animation?.getState() === Adw.AnimationState.PLAYING) {
            animation.pause();
        } else if (animation?.getState() === Adw.AnimationState.PAUSED) {
            animation.resume();
        } else {
            animation?.play();
        }
    };

    return { timed, spring, timedState, setTimedState, springState, setSpringState, playing, reset, skip, playPause };
};

const SampleAnimations = ({ sample, target, playback, timed, spring }: SampleAnimationsProps) => {
    const { damping, mass, stiffness } = spring;
    const params = useMemo(() => Adw.SpringParams.newFull(damping, mass, stiffness), [damping, mass, stiffness]);

    return (
        <>
            <AdwTimedAnimation
                ref={playback.timed}
                widget={sample}
                target={target}
                valueFrom={0}
                valueTo={1}
                duration={timed.duration}
                easing={timed.easing}
                repeatCount={timed.repeatCount}
                reverse={timed.reverse}
                alternate={timed.alternate}
                followEnableAnimationsSetting={false}
                onNotifyState={(state) => playback.setTimedState(state ?? Adw.AnimationState.IDLE)}
            />
            <AdwSpringAnimation
                ref={playback.spring}
                widget={sample}
                target={target}
                valueFrom={0}
                valueTo={1}
                springParams={params}
                initialVelocity={spring.velocity}
                epsilon={spring.epsilon}
                clamp={spring.clamp}
                followEnableAnimationsSetting={false}
                onNotifyState={(state) => playback.setSpringState(state ?? Adw.AnimationState.IDLE)}
            />
        </>
    );
};

const AnimationSample = ({ ref, progress }: { ref: Ref<Adw.Bin>; progress: RefObject<number> }) => (
    <AdwBin
        ref={ref}
        marginBottom={36}
        layoutManager={
            <GtkCustomLayout
                measure={(widget, orientation, forSize) =>
                    widget.getFirstChild()?.measure(orientation, forSize) ?? [0, 0, -1, -1]
                }
                allocate={(widget, width, height, baseline) => {
                    const child = widget.getFirstChild();

                    if (child === null) {
                        return;
                    }

                    const [childWidth] = child.measure(Gtk.Orientation.HORIZONTAL, -1);
                    const offset = Math.trunc((width - childWidth) * (progress.current - 0.5));

                    child.allocate(
                        width,
                        height,
                        baseline,
                        Gsk.Transform.new().translate(new Graphene.Point({ x: offset, y: 0 })),
                    );
                }}
            />
        }
    >
        <AdwBin halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER} name="animation-sample" />
    </AdwBin>
);

const PlaybackControls = ({ playback }: { playback: Playback }) => (
    <GtkBox
        textDirection={Gtk.TextDirection.LTR}
        valign={Gtk.Align.CENTER}
        halign={Gtk.Align.CENTER}
        marginTop={30}
        marginBottom={30}
        spacing={18}
    >
        <GtkButton
            iconName="media-skip-backward-symbolic"
            accessibleLabel="Reset animation"
            tooltipText="Reset"
            valign={Gtk.Align.CENTER}
            cssClasses={["circular", "flat"]}
            onClicked={playback.reset}
            sensitive={
                playback.timedState !== Adw.AnimationState.IDLE || playback.springState !== Adw.AnimationState.IDLE
            }
        />
        <GtkButton
            iconName={playback.playing ? "media-playback-pause-symbolic" : "media-playback-start-symbolic"}
            accessibleLabel={playback.playing ? "Pause animation" : "Play animation"}
            onClicked={playback.playPause}
            widthRequest={48}
            heightRequest={48}
            cssClasses={["circular", "suggested-action"]}
        />
        <GtkButton
            iconName="media-skip-forward-symbolic"
            accessibleLabel="Skip animation"
            tooltipText="Skip"
            valign={Gtk.Align.CENTER}
            cssClasses={["circular", "flat"]}
            sensitive={
                playback.timedState !== Adw.AnimationState.FINISHED &&
                playback.springState !== Adw.AnimationState.FINISHED
            }
            onClicked={playback.skip}
        />
    </GtkBox>
);

const TimedPreferences = ({ settings }: { settings: TimedSettings }) => {
    const [easingModel] = useState(() => Gtk.StringList.new(easingLabels));

    return (
        <AdwPreferencesGroup valign={Gtk.Align.START}>
            <AdwComboRow
                title="Easing"
                model={easingModel}
                selected={settings.easing}
                onNotifySelected={(next) => {
                    if (next !== null) {
                        settings.setEasing(next);
                    }
                }}
            />
            <NumberRow
                title="Duration"
                value={settings.duration}
                lower={100}
                upper={4000}
                step={50}
                page={100}
                onChange={settings.setDuration}
            />
            <NumberRow
                title="Repeat Count"
                value={settings.repeatCount}
                lower={0}
                upper={10}
                page={1}
                onChange={settings.setRepeatCount}
            />
            <AdwSwitchRow
                title="Reverse"
                active={settings.reverse}
                onNotifyActive={(active) => settings.setReverse(active ?? false)}
            />
            <AdwSwitchRow
                title="Alternate"
                active={settings.alternate}
                onNotifyActive={(active) => settings.setAlternate(active ?? false)}
            />
        </AdwPreferencesGroup>
    );
};

const SpringPreferences = ({ settings }: { settings: SpringSettings }) => (
    <AdwPreferencesGroup valign={Gtk.Align.START}>
        <NumberRow
            title="Initial Velocity"
            value={settings.velocity}
            lower={-1000}
            upper={1000}
            onChange={settings.setVelocity}
        />
        <NumberRow title="Damping" value={settings.damping} lower={0} upper={1000} onChange={settings.setDamping} />
        <NumberRow title="Mass" value={settings.mass} lower={1} upper={100} onChange={settings.setMass} />
        <NumberRow
            title="Stiffness"
            value={settings.stiffness}
            lower={1}
            upper={1000}
            onChange={settings.setStiffness}
        />
        <NumberRow
            title="Epsilon"
            value={settings.epsilon}
            lower={0.0001}
            upper={0.01}
            step={0.001}
            page={0.001}
            digits={5}
            onChange={settings.setEpsilon}
        />
        <AdwSwitchRow
            title="Clamp"
            active={settings.clamp}
            onNotifyActive={(active) => settings.setClamp(active ?? false)}
        />
    </AdwPreferencesGroup>
);

const AnimationPreferences = ({ kind, timed, spring, onKindChange }: AnimationPreferencesProps) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);

    return (
        <>
            <AdwPreferencesGroup>
                {stack && (
                    <AdwInlineViewSwitcher
                        stack={stack}
                        homogeneous
                        halign={Gtk.Align.CENTER}
                        widthRequest={250}
                        marginBottom={32}
                    />
                )}
            </AdwPreferencesGroup>
            <AdwClamp maximumSize={400} tighteningThreshold={300}>
                <AdwViewStack
                    ref={setStack}
                    vhomogeneous={false}
                    enableTransitions
                    visibleChildName={kind}
                    onNotifyVisibleChildName={(name) => {
                        if (name) {
                            onKindChange(name);
                        }
                    }}
                >
                    <AdwViewStackPage title="Timed" name="Timed">
                        <TimedPreferences settings={timed} />
                    </AdwViewStackPage>
                    <AdwViewStackPage title="Spring" name="Spring">
                        <SpringPreferences settings={spring} />
                    </AdwViewStackPage>
                </AdwViewStack>
            </AdwClamp>
        </>
    );
};

const AnimationsPage = () => {
    const [kind, setKind] = useState("Timed");
    const timed = useTimedSettings();
    const spring = useSpringSettings();
    const playback = usePlayback(kind);
    const { sample, target, progress, attachSample } = useAnimationSample();

    const changeKind = (next: string) => {
        setKind(next);
        playback.reset();
    };

    return (
        <>
            {sample &&
                target &&
                createPortal(
                    <SampleAnimations
                        sample={sample}
                        target={target}
                        playback={playback}
                        timed={timed}
                        spring={spring}
                    />,
                    rootElement,
                )}
            <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
                <GtkScrolledWindow hscrollbarPolicy={Gtk.PolicyType.NEVER}>
                    <GtkBox
                        orientation={Gtk.Orientation.VERTICAL}
                        valign={Gtk.Align.CENTER}
                        cssClasses={["timed-animation-page"]}
                    >
                        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                            <AdwClamp maximumSize={400} tighteningThreshold={300}>
                                <AnimationSample ref={attachSample} progress={progress} />
                            </AdwClamp>
                            <GtkLabel wrap justify={Gtk.Justification.CENTER} cssClasses={["title", "title-1"]}>
                                Animations
                            </GtkLabel>
                            <GtkLabel wrap justify={Gtk.Justification.CENTER} cssClasses={["body", "description"]}>
                                Simple transitions
                            </GtkLabel>
                        </GtkBox>
                        <PlaybackControls playback={playback} />
                        <AnimationPreferences kind={kind} timed={timed} spring={spring} onKindChange={changeKind} />
                    </GtkBox>
                </GtkScrolledWindow>
            </AdwToolbarView>
        </>
    );
};

export { AnimationsPage };
