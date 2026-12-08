#include <glib-object.h>

#define GTKX_TYPE_SHELF (gtkx_shelf_get_type())
G_DECLARE_FINAL_TYPE(GtkxShelf, gtkx_shelf, GTKX, SHELF, GObject)

struct _GtkxShelf
{
    GObject parent_instance;
    GPtrArray *items;
    GList *names;
    GHashTable *labels;
};

enum
{
    PROP_ITEMS = 1,
    PROP_NAMES,
    PROP_LABELS,
    N_PROPERTIES
};

G_DEFINE_FINAL_TYPE(GtkxShelf, gtkx_shelf, G_TYPE_OBJECT)

static void get_property(GObject *object, guint id, GValue *value, GParamSpec *pspec)
{
    GtkxShelf *self = GTKX_SHELF(object);

    switch (id) {
    case PROP_ITEMS:
        g_value_set_boxed(value, self->items);
        break;
    case PROP_NAMES:
        g_value_set_pointer(value, self->names);
        break;
    case PROP_LABELS:
        g_value_set_boxed(value, self->labels);
        break;
    default:
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
    }
}

static void finalize(GObject *object)
{
    GtkxShelf *self = GTKX_SHELF(object);

    g_ptr_array_unref(self->items);
    g_list_free_full(self->names, g_free);
    g_hash_table_unref(self->labels);
    G_OBJECT_CLASS(gtkx_shelf_parent_class)->finalize(object);
}

static void gtkx_shelf_class_init(GtkxShelfClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);

    object_class->get_property = get_property;
    object_class->finalize = finalize;
    g_object_class_install_property(object_class, PROP_ITEMS,
                                    g_param_spec_boxed("items", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READABLE));
    g_object_class_install_property(object_class, PROP_NAMES,
                                    g_param_spec_pointer("names", NULL, NULL, G_PARAM_READABLE));
    g_object_class_install_property(object_class, PROP_LABELS,
                                    g_param_spec_boxed("labels", NULL, NULL, G_TYPE_HASH_TABLE, G_PARAM_READABLE));
}

static void gtkx_shelf_init(GtkxShelf *self)
{
    self->items = g_ptr_array_new_with_free_func(g_object_unref);
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    self->names = g_list_append(g_list_append(NULL, g_strdup("first")), g_strdup("second"));
    self->labels = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    g_hash_table_insert(self->labels, g_strdup("mode"), g_strdup("shuffle"));
}

GtkxShelf *gtkx_shelf_new(void)
{
    return g_object_new(GTKX_TYPE_SHELF, NULL);
}
