import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { createStackNavigator, type StackScreenProps } from "@gtkx/navigation";

type BoardParams = { Board: undefined; Card: { cardId: string } };

const Stack = createStackNavigator<BoardParams>();

const Board = ({ navigation }: StackScreenProps<BoardParams, "Board">) => (
    <GtkBox halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
        <GtkButton
            label="Open card 7"
            onClicked={() => navigation.navigate("Card", { cardId: "7" })}
        />
    </GtkBox>
);

const Card = ({ route, navigation }: StackScreenProps<BoardParams, "Card">) => (
    <GtkBox
        orientation={Gtk.Orientation.VERTICAL}
        spacing={12}
        marginTop={12}
        marginBottom={24}
        marginStart={24}
        marginEnd={24}
    >
        <GtkLabel>{`Editing card ${route.params.cardId}`}</GtkLabel>
        <GtkButton label="Done" onClicked={() => navigation.goBack()} />
    </GtkBox>
);

export const Cards = () => (
    <Stack.Navigator>
        <Stack.Screen name="Board" component={Board} />
        <Stack.Group screenOptions={{ presentation: "modal" }}>
            <Stack.Screen name="Card" component={Card} />
        </Stack.Group>
    </Stack.Navigator>
);
