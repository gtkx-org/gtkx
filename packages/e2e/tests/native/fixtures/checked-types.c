#include <gio/gio.h>
#include <string.h>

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
typedef GPtrArray *(*GtkxCheckedItemArrayFactory) (gpointer user_data);

static gboolean received_null;
static gint finalized_items;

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
gtkx_checked_item_finalize (GObject *object)
{
  finalized_items++;
  G_OBJECT_CLASS (gtkx_checked_item_parent_class)->finalize (object);
}

static void
gtkx_checked_item_class_init (GtkxCheckedItemClass *klass)
{
  G_OBJECT_CLASS (klass)->finalize = gtkx_checked_item_finalize;
}

gint
gtkx_checked_finalized_items (void)
{
  return finalized_items;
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

GtkxCheckedItem *
gtkx_checked_item_new_for_value (const GValue *value)
{
  g_return_val_if_fail (G_VALUE_HOLDS_INT (value), NULL);

  return gtkx_checked_item_new ();
}

gint
gtkx_checked_item_value_int (const GValue *value)
{
  return G_VALUE_HOLDS_INT (value) ? g_value_get_int (value) : -1;
}

void
gtkx_checked_value_int_async (const GValue *value, GCancellable *cancellable, GAsyncReadyCallback callback,
                              gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_int (task, gtkx_checked_item_value_int (value));
  g_object_unref (task);
}

gint
gtkx_checked_value_int_finish (GAsyncResult *result, GError **error)
{
  return (gint) g_task_propagate_int (G_TASK (result), error);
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

gint
gtkx_checked_run_item_array_factory (GtkxCheckedItemArrayFactory factory, gpointer user_data)
{
  GPtrArray *items = factory (user_data);
  gint count = 0;

  for (guint i = 0; i < items->len; i++)
    count += gtkx_checked_item_is_item (g_ptr_array_index (items, i)) ? 1 : 0;
  g_ptr_array_unref (items);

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

static gint table_calls;

gint
gtkx_checked_sum_item_values (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += gtkx_checked_item_is_item (value) ? (gint) strlen (key) : 0;

  return sum;
}

gint
gtkx_checked_sum_item_keys (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += gtkx_checked_item_is_item (key) ? GPOINTER_TO_INT (value) : 0;

  return sum;
}

gint
gtkx_checked_sum_span_values (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += (gint) strlen (key) * gtkx_checked_span_length (value);

  return sum;
}

gint
gtkx_checked_sum_span_keys (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += gtkx_checked_span_length (key) * GPOINTER_TO_INT (value);

  return sum;
}

gint
gtkx_checked_sum_pair_keys (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint sum = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += gtkx_checked_pair_sum (key) * GPOINTER_TO_INT (value);

  return sum;
}

gint
gtkx_checked_take_item_values (GHashTable *table)
{
  gint sum = gtkx_checked_sum_item_values (table);

  g_hash_table_unref (table);

  return sum;
}

gint
gtkx_checked_take_item_keys (GHashTable *table)
{
  gint sum = gtkx_checked_sum_item_keys (table);

  g_hash_table_unref (table);

  return sum;
}

gint
gtkx_checked_take_item_keys_container (GHashTable *table)
{
  return gtkx_checked_take_item_keys (table);
}

gint
gtkx_checked_take_span_values (GHashTable *table)
{
  gint sum = gtkx_checked_sum_span_values (table);

  g_hash_table_unref (table);

  return sum;
}

gint
gtkx_checked_take_span_keys (GHashTable *table)
{
  gint sum = gtkx_checked_sum_span_keys (table);

  g_hash_table_unref (table);

  return sum;
}

gint
gtkx_checked_take_pair_keys (GHashTable *table)
{
  gint sum = gtkx_checked_sum_pair_keys (table);

  g_hash_table_unref (table);

  return sum;
}

gint
gtkx_checked_table_calls (void)
{
  return table_calls;
}

static GPtrArray *kept;

static gint
keep (GPtrArray *array)
{
  g_clear_pointer (&kept, g_ptr_array_unref);
  kept = array;

  return (gint) array->len;
}

gint
gtkx_checked_keep_spans (GPtrArray *spans)
{
  return keep (spans);
}

gint
gtkx_checked_keep_spans_container (GPtrArray *spans)
{
  return keep (spans);
}

gint
gtkx_checked_keep_pairs (GPtrArray *pairs)
{
  return keep (pairs);
}

gint
gtkx_checked_keep_pairs_container (GPtrArray *pairs)
{
  return keep (pairs);
}

gint
gtkx_checked_keep_items (GPtrArray *items)
{
  return keep (items);
}

gint
gtkx_checked_keep_items_container (GPtrArray *items)
{
  return keep (items);
}

gint
gtkx_checked_keep_strings (GPtrArray *strings)
{
  return keep (strings);
}

gint
gtkx_checked_take_spans_container (GPtrArray *spans)
{
  gint sum = 0;

  for (guint i = 0; i < spans->len; i++)
    sum += gtkx_checked_span_length (g_ptr_array_index (spans, i));
  g_ptr_array_unref (spans);

  return sum;
}

gint
gtkx_checked_kept_span_sum (void)
{
  gint sum = 0;

  for (guint i = 0; i < kept->len; i++)
    sum += gtkx_checked_span_length (g_ptr_array_index (kept, i));

  return sum;
}

gint
gtkx_checked_kept_pair_sum (void)
{
  gint sum = 0;

  for (guint i = 0; i < kept->len; i++)
    sum += gtkx_checked_pair_sum (g_ptr_array_index (kept, i));

  return sum;
}

gint
gtkx_checked_kept_item_count (void)
{
  gint count = 0;

  for (guint i = 0; i < kept->len; i++)
    count += gtkx_checked_item_is_item (g_ptr_array_index (kept, i)) ? 1 : 0;

  return count;
}

gint
gtkx_checked_kept_string_length (void)
{
  gint length = 0;

  for (guint i = 0; i < kept->len; i++)
    length += (gint) strlen (g_ptr_array_index (kept, i));

  return length;
}

void
gtkx_checked_release_kept (void)
{
  g_clear_pointer (&kept, g_ptr_array_unref);
}
