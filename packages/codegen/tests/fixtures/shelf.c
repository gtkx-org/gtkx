#include <glib-object.h>

#define GTKX_TYPE_SHELF (gtkx_shelf_get_type())
G_DECLARE_FINAL_TYPE(GtkxShelf, gtkx_shelf, GTKX, SHELF, GObject)

struct _GtkxShelf
{
    GObject parent_instance;
    GPtrArray *items;
    GList *names;
    GHashTable *labels;
    GList *volumes;
    GPtrArray *boxes;
};

enum
{
    PROP_ITEMS = 1,
    PROP_NAMES,
    PROP_LABELS,
    PROP_VOLUMES,
    PROP_BOXES,
    PROP_CONTENTS,
    N_PROPERTIES
};

G_DEFINE_FINAL_TYPE(GtkxShelf, gtkx_shelf, G_TYPE_OBJECT)

static gpointer ref_volume(gconstpointer volume, gpointer data G_GNUC_UNUSED)
{
    return g_object_ref((gpointer)volume);
}

static GList *copy_volumes(GList *volumes)
{
    return g_list_copy_deep(volumes, ref_volume, NULL);
}

static void free_volumes(GList *volumes)
{
    g_list_free_full(volumes, g_object_unref);
}

typedef GList GtkxVolumeList;
G_DEFINE_BOXED_TYPE(GtkxVolumeList, gtkx_volume_list, copy_volumes, free_volumes)

GList *gtkx_shelf_get_volumes(GtkxShelf *self)
{
    return copy_volumes(self->volumes);
}

void gtkx_shelf_add_volume(GtkxShelf *self, GObject *volume)
{
    self->volumes = g_list_append(self->volumes, g_object_ref(volume));
    g_object_notify(G_OBJECT(self), "volumes");
}

GPtrArray *gtkx_shelf_get_boxes(GtkxShelf *self)
{
    return self->boxes;
}

GHashTable *gtkx_shelf_get_contents(GtkxShelf *self)
{
    return self->labels;
}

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
    case PROP_VOLUMES:
        g_value_take_boxed(value, gtkx_shelf_get_volumes(self));
        break;
    case PROP_BOXES:
        g_value_set_boxed(value, self->boxes);
        break;
    case PROP_CONTENTS:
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
    free_volumes(self->volumes);
    g_ptr_array_unref(self->boxes);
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
    g_object_class_install_property(
        object_class, PROP_VOLUMES,
        g_param_spec_boxed("volumes", NULL, NULL, gtkx_volume_list_get_type(), G_PARAM_READABLE));
    g_object_class_install_property(object_class, PROP_BOXES,
                                    g_param_spec_boxed("boxes", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READABLE));
    g_object_class_install_property(object_class, PROP_CONTENTS,
                                    g_param_spec_boxed("contents", NULL, NULL, G_TYPE_HASH_TABLE, G_PARAM_READABLE));
}

static void gtkx_shelf_init(GtkxShelf *self)
{
    self->items = g_ptr_array_new_with_free_func(g_object_unref);
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    self->boxes = g_ptr_array_new_with_free_func((GDestroyNotify)g_bytes_unref);
    g_ptr_array_add(self->boxes, g_bytes_new_static("box", 3));
    self->names = g_list_append(g_list_append(NULL, g_strdup("first")), g_strdup("second"));
    self->labels = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    g_hash_table_insert(self->labels, g_strdup("mode"), g_strdup("shuffle"));
}

GtkxShelf *gtkx_shelf_new(void)
{
    return g_object_new(GTKX_TYPE_SHELF, NULL);
}
