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
  GHashTable *spans;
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
typedef const gint *(*GtkxCheckedFixedFactory) (gpointer user_data);
typedef void (*GtkxCheckedFixedFiller) (gint **values, gpointer user_data);
typedef GByteArray *(*GtkxCheckedBytesFactory) (gpointer user_data);
typedef GList *(*GtkxCheckedIntListFactory) (gpointer user_data);
typedef GHashTable *(*GtkxCheckedItemArrayTableFactory) (gpointer user_data);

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
  g_clear_pointer (&((GtkxCheckedItem *) object)->spans, g_hash_table_unref);
  G_OBJECT_CLASS (gtkx_checked_item_parent_class)->finalize (object);
}

static void
gtkx_checked_item_set_property (GObject *object, guint property_id, const GValue *value, GParamSpec *pspec)
{
  GtkxCheckedItem *self = (GtkxCheckedItem *) object;

  (void) property_id;
  (void) pspec;
  g_clear_pointer (&self->spans, g_hash_table_unref);
  self->spans = g_value_dup_boxed (value);
}

static void
gtkx_checked_item_get_property (GObject *object, guint property_id, GValue *value, GParamSpec *pspec)
{
  (void) property_id;
  (void) pspec;
  g_value_set_boxed (value, ((GtkxCheckedItem *) object)->spans);
}

static void
gtkx_checked_item_class_init (GtkxCheckedItemClass *klass)
{
  GObjectClass *object_class = G_OBJECT_CLASS (klass);

  object_class->finalize = gtkx_checked_item_finalize;
  object_class->set_property = gtkx_checked_item_set_property;
  object_class->get_property = gtkx_checked_item_get_property;
  g_object_class_install_property (object_class, 1,
                                   g_param_spec_boxed ("spans", NULL, NULL, G_TYPE_HASH_TABLE, G_PARAM_READWRITE));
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

gint
gtkx_checked_run_fixed_factory (GtkxCheckedFixedFactory factory, gpointer user_data)
{
  const gint *values = factory (user_data);

  received_null = values == NULL;

  return values == NULL ? -1 : values[0] + values[1] + values[2] + values[3];
}

gint
gtkx_checked_run_fixed_filler (GtkxCheckedFixedFiller filler, gpointer user_data)
{
  gint *values = NULL;
  gint sum;

  filler (&values, user_data);
  received_null = values == NULL;
  if (values == NULL)
    return -1;
  sum = values[0] + values[1] + values[2] + values[3];
  g_free (values);

  return sum;
}

gint
gtkx_checked_run_bytes_factory (GtkxCheckedBytesFactory factory, gpointer user_data)
{
  GByteArray *bytes = factory (user_data);

  received_null = bytes == NULL;

  return bytes == NULL ? -1 : (gint) bytes->len;
}

gint
gtkx_checked_run_int_list_factory (GtkxCheckedIntListFactory factory, gpointer user_data)
{
  GList *values = factory (user_data);
  gint sum = 0;

  received_null = values == NULL;
  for (GList *link = values; link != NULL; link = link->next)
    sum += GPOINTER_TO_INT (link->data);

  return sum;
}

gint
gtkx_checked_run_item_array_table_factory (GtkxCheckedItemArrayTableFactory factory, gpointer user_data)
{
  GHashTable *table = factory (user_data);

  received_null = table == NULL;

  return table == NULL ? -1 : (gint) g_hash_table_size (table);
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
gtkx_checked_count_item_arrays (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  gint count = 0;

  table_calls++;
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    count += (gint) ((GPtrArray *) value)->len;

  return count;
}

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

typedef struct
{
  gint id;
} GtkxCheckedTag;

static GtkxCheckedTag tags[2] = { { 1 }, { 2 } };
static GHashTable *kept_table;
static GtkxCheckedItem *set_items[2];

gint
gtkx_checked_keep_spans_lent (GPtrArray *spans)
{
  return keep (g_ptr_array_ref (spans));
}

static gint
keep_table (GHashTable *table)
{
  g_clear_pointer (&kept_table, g_hash_table_unref);
  kept_table = g_hash_table_ref (table);

  return (gint) g_hash_table_size (table);
}

gint
gtkx_checked_keep_span_table (GHashTable *table)
{
  return keep_table (table);
}

gint
gtkx_checked_keep_span_groups (GHashTable *groups)
{
  return keep_table (groups);
}

static gint
span_table_sum (GHashTable *table)
{
  GHashTableIter iter;
  gpointer value;
  gint sum = 0;

  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, NULL, &value))
    sum += gtkx_checked_span_length (value);

  return sum;
}

gint
gtkx_checked_kept_table_span_sum (void)
{
  return span_table_sum (kept_table);
}

gint
gtkx_checked_kept_group_span_sum (void)
{
  GHashTableIter iter;
  gpointer value;
  gint sum = 0;

  g_hash_table_iter_init (&iter, kept_table);
  while (g_hash_table_iter_next (&iter, NULL, &value))
    for (guint i = 0; i < ((GPtrArray *) value)->len; i++)
      sum += gtkx_checked_span_length (g_ptr_array_index ((GPtrArray *) value, i));

  return sum;
}

void
gtkx_checked_release_kept_table (void)
{
  g_clear_pointer (&kept_table, g_hash_table_unref);
}

gint
gtkx_checked_item_span_sum (GtkxCheckedItem *self)
{
  return span_table_sum (self->spans);
}

gint
gtkx_checked_add_items_to_set (GHashTable *set)
{
  for (gint i = 0; i < 2; i++)
    {
      if (set_items[i] == NULL)
        set_items[i] = gtkx_checked_item_new ();
      g_hash_table_add (set, set_items[i]);
    }

  return (gint) g_hash_table_size (set);
}

void
gtkx_checked_release_set_items (void)
{
  for (gint i = 0; i < 2; i++)
    g_clear_object (&set_items[i]);
}

GtkxCheckedTag *
gtkx_checked_tag_get (gint index)
{
  return &tags[index];
}

gint
gtkx_checked_count_tags (GPtrArray *array)
{
  gint sum = 0;

  for (guint i = 0; i < array->len; i++)
    sum += ((GtkxCheckedTag *) g_ptr_array_index (array, i))->id;

  return sum;
}

gint
gtkx_checked_chunk_sizes (GBytes **chunks, gint n_chunks)
{
  gint sizes = 0;

  for (gint i = 0; i < n_chunks; i++)
    sizes = sizes * 10 + (gint) g_bytes_get_size (chunks[i]);

  return sizes;
}

gint
gtkx_checked_sum_chunk_values (GHashTable *table)
{
  GHashTableIter iter;
  gpointer value;
  gint sum = 0;

  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, NULL, &value))
    sum += (gint) g_bytes_get_size (value);

  return sum;
}

gint
gtkx_checked_take_ints (gint *values, gint n_values)
{
  gint sum = 0;

  for (gint i = 0; i < n_values; i++)
    sum += values[i];

  g_free (values);

  return sum;
}

gint
gtkx_checked_take_terminated_ints (gint *values)
{
  gint sum = 0;

  for (gint *value = values; *value != 0; value++)
    sum += *value;

  g_free (values);

  return sum;
}
