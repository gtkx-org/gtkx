import * as Adw from "@gtkx/gi/adw";
import {
    AdwApplicationWindow,
    AdwBreakpoint,
    AdwHeaderBar,
    AdwStatusPage,
    AdwToolbarView,
    AdwViewStack,
    AdwViewStackPage,
    AdwViewSwitcher,
    AdwViewSwitcherBar,
} from "@gtkx/jsx/adw";
import { flushSync } from "@gtkx/react";
import { useState } from "react";

const narrow = Adw.BreakpointCondition.parse("max-width: 500sp");

export const MainWindow = () => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);
    const [isNarrow, setIsNarrow] = useState(false);

    return (
        <AdwApplicationWindow
            title="Music"
            widthRequest={360}
            heightRequest={294}
            breakpoints={
                <AdwBreakpoint
                    condition={narrow}
                    onApply={() => flushSync(() => setIsNarrow(true))}
                    onUnapply={() => flushSync(() => setIsNarrow(false))}
                />
            }
        >
            <AdwToolbarView
                top={
                    <AdwHeaderBar
                        titleWidget={
                            isNarrow ? null : (
                                <AdwViewSwitcher
                                    stack={stack}
                                    policy={Adw.ViewSwitcherPolicy.WIDE}
                                />
                            )
                        }
                    />
                }
                bottom={<AdwViewSwitcherBar stack={stack} reveal={isNarrow} />}
            >
                <AdwViewStack ref={setStack}>
                    <AdwViewStackPage
                        title="Albums"
                        iconName="media-optical-symbolic"
                    >
                        <AdwStatusPage title="No Albums" />
                    </AdwViewStackPage>
                    <AdwViewStackPage
                        title="Songs"
                        iconName="audio-x-generic-symbolic"
                    >
                        <AdwStatusPage title="No Songs" />
                    </AdwViewStackPage>
                </AdwViewStack>
            </AdwToolbarView>
        </AdwApplicationWindow>
    );
};
