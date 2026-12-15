#include <glib-object.h>

typedef struct
{
  gint first;
  gint second;
} GtkxCheckedPair;

typedef struct
{
  gint a;
  gint b;
  gint c;
  gint d;
} GtkxCheckedQuad;

typedef struct
{
  gint start;
  gint end;
} GtkxCheckedSpan;

typedef struct
{
  gint a;
  gint b;
  gint c;
  gint d;
} GtkxCheckedFrame;

typedef struct
{
  GtkxCheckedSpan span;
  GtkxCheckedPair pair;
} GtkxCheckedHolder;

typedef struct
{
  GObject parent_instance;
} GtkxCheckedItem;

typedef struct
{
  GObjectClass parent_class;
} GtkxCheckedItemClass;

typedef GtkxCheckedItem *(*GtkxCheckedItemFactory) (gpointer user_data);
typedef const GtkxCheckedQuad *(*GtkxCheckedQuadFactory) (gpointer user_data);
typedef void (*GtkxCheckedItemFiller) (GtkxCheckedItem **item, gpointer user_data);
typedef GList *(*GtkxCheckedItemListFactory) (gpointer user_data);

static gboolean received_null;

static gpointer
span_copy (gpointer span)
{
  return g_memdup2 (span, sizeof (GtkxCheckedSpan));
}

static gpointer
frame_copy (gpointer frame)
{
  return g_memdup2 (frame, sizeof (GtkxCheckedFrame));
}

G_DEFINE_BOXED_TYPE (GtkxCheckedSpan, gtkx_checked_span, span_copy, g_free)
G_DEFINE_BOXED_TYPE (GtkxCheckedFrame, gtkx_checked_frame, frame_copy, g_free)
G_DEFINE_TYPE (GtkxCheckedItem, gtkx_checked_item, G_TYPE_OBJECT)

static void
gtkx_checked_item_class_init (GtkxCheckedItemClass *klass)
{
  (void) klass;
}

static void
gtkx_checked_item_init (GtkxCheckedItem *self)
{
  (void) self;
}

GtkxCheckedItem *
gtkx_checked_item_new (void)
{
  return g_object_new (gtkx_checked_item_get_type (), NULL);
}

gint
gtkx_checked_pair_sum (const GtkxCheckedPair *pair)
{
  return pair->first + pair->second;
}

gint
gtkx_checked_quad_sum (const GtkxCheckedQuad *quad)
{
  return quad->a + quad->b + quad->c + quad->d;
}

gint
gtkx_checked_span_length (const GtkxCheckedSpan *span)
{
  return span->end - span->start;
}

gint
gtkx_checked_frame_sum (const GtkxCheckedFrame *frame)
{
  return frame->a + frame->b + frame->c + frame->d;
}

gboolean
gtkx_checked_item_is_item (GtkxCheckedItem *item)
{
  return G_TYPE_CHECK_INSTANCE_TYPE (item, gtkx_checked_item_get_type ());
}

void
gtkx_checked_run_item_factory (GtkxCheckedItemFactory factory, gpointer user_data)
{
  GtkxCheckedItem *item = factory (user_data);

  received_null = item == NULL;
  g_clear_object (&item);
}

gint
gtkx_checked_run_quad_factory (GtkxCheckedQuadFactory factory, gpointer user_data)
{
  const GtkxCheckedQuad *quad = factory (user_data);

  received_null = quad == NULL;

  return quad == NULL ? -1 : gtkx_checked_quad_sum (quad);
}

void
gtkx_checked_run_item_filler (GtkxCheckedItemFiller filler, gpointer user_data)
{
  GtkxCheckedItem *item = NULL;

  filler (&item, user_data);
  received_null = item == NULL;
  g_clear_object (&item);
}

gint
gtkx_checked_run_item_list_factory (GtkxCheckedItemListFactory factory, gpointer user_data)
{
  GList *items = factory (user_data);
  gint count = 0;

  received_null = items == NULL;
  for (GList *link = items; link != NULL; link = link->next)
    count += gtkx_checked_item_is_item (link->data) ? 1 : 0;
  g_list_free_full (items, g_object_unref);

  return count;
}

gboolean
gtkx_checked_received_null (void)
{
  return received_null;
}

gint
gtkx_checked_take_pair_values (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += gtkx_checked_pair_sum (value);
  g_hash_table_unref (table);

  return sum;
}
