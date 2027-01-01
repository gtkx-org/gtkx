#include <glib-object.h>

#define GTKX_TYPE_FIELD (gtkx_field_get_type())
G_DECLARE_FINAL_TYPE(GtkxField, gtkx_field, GTKX, FIELD, GObject)

struct _GtkxField
{
    GObject parent_instance;
    GValue content;
};

G_DEFINE_FINAL_TYPE(GtkxField, gtkx_field, G_TYPE_OBJECT)

static void clear_value(gpointer value)
{
    g_value_unset(value);
    g_free(value);
}

static GValue *copy_value(const GValue *value)
{
    GValue *copy = g_new0(GValue, 1);
    g_value_init(copy, G_VALUE_TYPE(value));
    g_value_copy(value, copy);

    return copy;
}

GtkxField *gtkx_field_new(void)
{
    return g_object_new(GTKX_TYPE_FIELD, NULL);
}

void gtkx_field_set_content(GtkxField *self, GList *values)
{
    const GValue *content = g_list_last(values)->data;

    if (G_IS_VALUE(&self->content))
        g_value_unset(&self->content);

    g_value_init(&self->content, G_VALUE_TYPE(content));
    g_value_copy(content, &self->content);
    g_object_notify(G_OBJECT(self), "value");
}

void gtkx_field_take_content(GtkxField *self, GValue *value)
{
    GList values = {.data = value};
    gtkx_field_set_content(self, &values);
    g_boxed_free(G_TYPE_VALUE, value);
}

gboolean gcr_certificate_field_get_value(GtkxField *self, GValue *value)
{
    return G_IS_VALUE(value) && g_value_transform(&self->content, value);
}

GList *gtkx_field_get_parts(GtkxField *self)
{
    GValue *size = g_new0(GValue, 1);
    g_value_init(size, G_TYPE_INT);
    g_value_set_int(size, 2);

    return g_list_append(g_list_append(NULL, copy_value(&self->content)), size);
}

GHashTable *gtkx_field_get_details(GtkxField *self)
{
    GHashTable *details = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, clear_value);
    g_hash_table_insert(details, g_strdup("content"), copy_value(&self->content));

    return details;
}

static void gtkx_field_get_property(GObject *object, guint property_id G_GNUC_UNUSED, GValue *value,
                                    GParamSpec *pspec G_GNUC_UNUSED)
{
    GtkxField *self = GTKX_FIELD(object);
    g_value_set_boxed(value, G_IS_VALUE(&self->content) ? &self->content : NULL);
}

static void gtkx_field_finalize(GObject *object)
{
    GtkxField *self = GTKX_FIELD(object);

    if (G_IS_VALUE(&self->content))
        g_value_unset(&self->content);

    G_OBJECT_CLASS(gtkx_field_parent_class)->finalize(object);
}

static void gtkx_field_class_init(GtkxFieldClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);
    object_class->get_property = gtkx_field_get_property;
    object_class->finalize = gtkx_field_finalize;
    g_object_class_install_property(
        object_class, 1,
        g_param_spec_boxed("value", NULL, NULL, G_TYPE_VALUE, G_PARAM_READABLE | G_PARAM_STATIC_STRINGS));
}

static void gtkx_field_init(GtkxField *self G_GNUC_UNUSED)
{
}
