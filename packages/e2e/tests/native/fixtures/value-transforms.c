#include <glib-object.h>

static void fraction_value_init(GValue *value)
{
    value->data[0].v_int = 0;
    value->data[1].v_int = 1;
}

static void fraction_value_copy(const GValue *source, GValue *destination)
{
    destination->data[0].v_int = source->data[0].v_int;
    destination->data[1].v_int = source->data[1].v_int;
}

static void fraction_to_string(const GValue *source, GValue *destination)
{
    g_value_take_string(destination, g_strdup_printf("%d/%d", source->data[0].v_int, source->data[1].v_int));
}

static const GTypeValueTable fraction_value_table = {
    .value_init = fraction_value_init,
    .value_copy = fraction_value_copy,
};

static GType register_uninstantiable(const gchar *name)
{
    const GTypeInfo info = { .value_table = &fraction_value_table };
    const GTypeFundamentalInfo fundamental_info = { 0 };

    return g_type_register_fundamental(g_type_fundamental_next(), g_intern_static_string(name), &info,
                                       &fundamental_info, 0);
}

GType gtkx_fraction_get_type(void)
{
    static gsize type = 0;

    if (g_once_init_enter(&type)) {
        GType registered = register_uninstantiable("GtkxFraction");
        g_value_register_transform_func(registered, G_TYPE_STRING, fraction_to_string);
        g_once_init_leave(&type, registered);
    }

    return type;
}

GType gtkx_opaque_get_type(void)
{
    static gsize type = 0;

    if (g_once_init_enter(&type)) {
        g_once_init_leave(&type, register_uninstantiable("GtkxOpaque"));
    }

    return type;
}

static void fraction_set(GValue *value, gint numerator, gint denominator)
{
    value->data[0].v_int = numerator;
    value->data[1].v_int = denominator;
}

const GValue *gtkx_frame_rate(void)
{
    static GValue rate = G_VALUE_INIT;

    if (!G_IS_VALUE(&rate)) {
        g_value_init(&rate, gtkx_fraction_get_type());
        fraction_set(&rate, 30000, 1001);
    }

    return &rate;
}
