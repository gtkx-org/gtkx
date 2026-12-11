#include <glib-object.h>
#include <malloc.h>

#define GTKX_TYPE_RECYCLED_OBJECT (gtkx_recycled_object_get_type())
G_DECLARE_FINAL_TYPE(GtkxRecycledObject, gtkx_recycled_object, GTKX, RECYCLED_OBJECT, GObject)

/* More blocks than glibc's per-thread cache keeps for one size class, which is 16 in glibc 2.43. */
#define CACHE_DRAIN 64

struct _GtkxRecycledObject
{
    GObject parent_instance;
};

static GObject *survivor;
static gboolean has_survived;

G_DEFINE_FINAL_TYPE(GtkxRecycledObject, gtkx_recycled_object, G_TYPE_OBJECT)

static void dispose(GObject *object)
{
    if (!has_survived) {
        has_survived = TRUE;
        survivor = g_object_ref(object);
    }

    G_OBJECT_CLASS(gtkx_recycled_object_parent_class)->dispose(object);
}

static void gtkx_recycled_object_class_init(GtkxRecycledObjectClass *klass)
{
    G_OBJECT_CLASS(klass)->dispose = dispose;
}

static void gtkx_recycled_object_init(GtkxRecycledObject *self)
{
    (void)self;
}

GObject *gtkx_recycled_object_new(void)
{
    return g_object_new(GTKX_TYPE_RECYCLED_OBJECT, NULL);
}

gboolean gtkx_recycled_object_has_survivor(void)
{
    return survivor != NULL;
}

/* Finalizes the object that survived its first dispose and creates an object in the block it occupied. glibc gives a
 * freed block to the next request of the block's size class, if its per-thread cache for that class had room for it.
 * That class can be larger than the one the survivor asked for, so the new object's type asks for the whole block,
 * which a GObject starts wherever pointers are 64 bits wide, and the cache is emptied before the survivor is freed. */
GObject *gtkx_recycled_object_replace_survivor(void)
{
    gsize block_size = malloc_usable_size(survivor);
    GType type = g_type_register_static_simple(G_TYPE_OBJECT, "GtkxRecycledReplacement", sizeof(GObjectClass), NULL,
                                               block_size, NULL, G_TYPE_FLAG_FINAL);
    gpointer drained[CACHE_DRAIN];
    GObject *replacement;

    g_type_class_get(type);
    for (guint index = 0; index < CACHE_DRAIN; index++) {
        drained[index] = g_malloc(block_size);
    }
    g_clear_object(&survivor);
    replacement = g_object_new(type, NULL);
    for (guint index = 0; index < CACHE_DRAIN; index++) {
        g_free(drained[index]);
    }

    return replacement;
}
