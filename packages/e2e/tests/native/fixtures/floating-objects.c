#include <glib-object.h>

typedef struct {
    GInitiallyUnowned parent_instance;
    guint id;
} GtkxFloatingObject;

typedef struct {
    GInitiallyUnownedClass parent_class;
} GtkxFloatingObjectClass;

static guint next_id;
static GHashTable *finalized;
static GtkxFloatingObject *parent_child;

G_DEFINE_TYPE(GtkxFloatingObject, gtkx_floating_object, G_TYPE_INITIALLY_UNOWNED)

static void gtkx_floating_object_finalize(GObject *object)
{
    g_hash_table_add(finalized, GUINT_TO_POINTER(((GtkxFloatingObject *)object)->id));
    G_OBJECT_CLASS(gtkx_floating_object_parent_class)->finalize(object);
}

static void gtkx_floating_object_class_init(GtkxFloatingObjectClass *klass)
{
    finalized = g_hash_table_new(g_direct_hash, g_direct_equal);
    G_OBJECT_CLASS(klass)->finalize = gtkx_floating_object_finalize;
}

static void gtkx_floating_object_init(GtkxFloatingObject *self)
{
    self->id = ++next_id;
}

GtkxFloatingObject *gtkx_floating_object_new(void)
{
    return g_object_new(gtkx_floating_object_get_type(), NULL);
}

guint gtkx_floating_object_id(GtkxFloatingObject *self)
{
    return self->id;
}

gboolean gtkx_floating_object_was_finalized(guint id)
{
    return g_hash_table_contains(finalized, GUINT_TO_POINTER(id));
}

void gtkx_floating_parent_add(GtkxFloatingObject *child)
{
    parent_child = g_object_ref_sink(child);
}

void gtkx_floating_parent_remove(void)
{
    g_clear_object(&parent_child);
}
