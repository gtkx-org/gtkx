import type { ComponentType, ReactNode } from "react";
import { NavigationContainer, type NavigationContainerProps } from "./navigation-container.js";

/** Props of the component returned by {@link createStaticNavigation}. */
type StaticNavigationProps<ParamList extends object = ReactNavigation.RootParamList> = Omit<
    NavigationContainerProps<ParamList>,
    "children"
>;

/** The component {@link createStaticNavigation} returns, generic over the param list of its `ref`. */
type StaticNavigationComponent = <ParamList extends object = ReactNavigation.RootParamList>(
    props: StaticNavigationProps<ParamList>,
) => ReactNode;

/** The part of a static navigator config {@link createStaticNavigation} consumes. */
type StaticNavigationTree = {
    /** Returns the component rendering the configured navigator. */
    getComponent: () => ComponentType;
};

/** Turns a static navigator config into a root component: a {@link NavigationContainer} around the tree. */
function createStaticNavigation(tree: StaticNavigationTree): StaticNavigationComponent {
    const Tree = tree.getComponent();

    const StaticNavigation: StaticNavigationComponent = (props) => (
        <NavigationContainer {...props}>
            <Tree />
        </NavigationContainer>
    );

    return StaticNavigation;
}

export {
    createStaticNavigation,
    type StaticNavigationComponent,
    type StaticNavigationProps,
    type StaticNavigationTree,
};
