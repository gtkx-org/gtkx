#include <gio/gio.h>
#include <string.h>

/* The functions of Camel, GMime, gcr, uhttpmock, GEGL, GStreamer Editing Services and libgda whose published definition the
 * code generator corrects, with the ownership their libraries give each value. */

#define HEAD_ROOM 64

typedef struct {
  guint refcount;
  gchar *text;
} CamelContentType;

static CamelContentType *
camel_content_type_ref (CamelContentType *type)
{
  type->refcount++;
  return type;
}

static void
camel_content_type_unref (CamelContentType *type)
{
  if (--type->refcount > 0)
    return;
  g_free (type->text);
  g_free (type);
}

G_DEFINE_BOXED_TYPE (CamelContentType, camel_content_type, camel_content_type_ref, camel_content_type_unref)

gchar *
camel_content_type_simple (CamelContentType *type)
{
  return g_strdup (type->text);
}

/* Returns the type of the current part, which the parser keeps. */
CamelContentType *
camel_mime_parser_content_type (void)
{
  static CamelContentType *current;

  if (current == NULL) {
    current = g_new0 (CamelContentType, 1);
    current->refcount = 1;
    current->text = g_strdup ("text/plain");
  }

  return current;
}

/* Gives a part of the buffer the parser reads into. */
gint
camel_mime_parser_step (gchar **databuffer, gsize *datalength)
{
  static gchar *buffer;

  if (buffer == NULL)
    buffer = g_strdup ("Subject: x\r\n\r\nhello");

  *databuffer = strstr (buffer, "hello");
  *datalength = strlen (*databuffer);
  return 1;
}

/* Gives the names and the values of the current tag, which the parser keeps. */
const GPtrArray *
camel_html_parser_attr_list (const GPtrArray **values)
{
  static GPtrArray *names;
  static GPtrArray *contents;

  if (names == NULL) {
    names = g_ptr_array_new ();
    g_ptr_array_add (names, "href");
    contents = g_ptr_array_new ();
    g_ptr_array_add (contents, "x");
  }

  *values = contents;
  return names;
}

typedef struct {
  GObject parent_instance;
  gchar *outreal;
} CamelMimeFilter;

typedef struct {
  GObjectClass parent_class;
  void (*filter) (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out, gsize *outlen,
                  gsize *outprespace);
  void (*complete) (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out, gsize *outlen,
                    gsize *outprespace);
} CamelMimeFilterClass;

G_DEFINE_TYPE (CamelMimeFilter, camel_mime_filter, G_TYPE_OBJECT)

static void
camel_mime_filter_finalize (GObject *object)
{
  g_free (((CamelMimeFilter *) object)->outreal);
  G_OBJECT_CLASS (camel_mime_filter_parent_class)->finalize (object);
}

/* Writes `in` in upper case behind the head room of the buffer that the filter uses for each call. */
static void
camel_mime_filter_to_upper (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out,
                            gsize *outlen, gsize *outprespace)
{
  self->outreal = g_realloc (self->outreal, HEAD_ROOM + len);
  for (gsize index = 0; index < len; index++)
    self->outreal[HEAD_ROOM + index] = g_ascii_toupper (in[index]);

  *out = self->outreal + HEAD_ROOM;
  *outlen = len;
  *outprespace = prespace;
}

static void
camel_mime_filter_class_init (CamelMimeFilterClass *klass)
{
  G_OBJECT_CLASS (klass)->finalize = camel_mime_filter_finalize;
  klass->filter = camel_mime_filter_to_upper;
  klass->complete = camel_mime_filter_to_upper;
}

static void
camel_mime_filter_init (CamelMimeFilter *self)
{
  (void) self;
}

/* Fills the head room of `in` with zeros. */
static void
use_head_room (const gchar *in, gsize prespace)
{
  memset ((gchar *) in - prespace, 0, prespace);
}

void
camel_mime_filter_filter (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out,
                          gsize *outlen, gsize *outprespace)
{
  use_head_room (in, prespace);
  ((CamelMimeFilterClass *) G_OBJECT_GET_CLASS (self))->filter (self, in, len, prespace, out, outlen, outprespace);
}

void
camel_mime_filter_complete (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out,
                            gsize *outlen, gsize *outprespace)
{
  use_head_room (in, prespace);
  ((CamelMimeFilterClass *) G_OBJECT_GET_CLASS (self))->complete (self, in, len, prespace, out, outlen, outprespace);
}

/* Passes `text` through both filters, as a stream does, and returns the two outputs, read after both filters ran. */
gchar *
camel_mime_filter_chain (CamelMimeFilter *first, CamelMimeFilter *second, const gchar *text)
{
  gchar *middle, *end;
  gsize middle_len, end_len, room;

  camel_mime_filter_filter (first, text, strlen (text), 0, &middle, &middle_len, &room);
  camel_mime_filter_filter (second, middle, middle_len, room, &end, &end_len, &room);

  return g_strdup_printf ("%.*s %.*s", (int) middle_len, middle, (int) end_len, end);
}

/* GMime's filter works as Camel's does. */
typedef CamelMimeFilter GMimeFilter;
typedef CamelMimeFilterClass GMimeFilterClass;

G_DEFINE_TYPE (GMimeFilter, g_mime_filter, camel_mime_filter_get_type ())

static void
g_mime_filter_class_init (GMimeFilterClass *klass)
{
  (void) klass;
}

static void
g_mime_filter_init (GMimeFilter *self)
{
  (void) self;
}

void
g_mime_filter_filter (GMimeFilter *self, gchar *inbuf, gsize inlen, gsize prespace, gchar **outbuf, gsize *outlen,
                      gsize *outprespace)
{
  camel_mime_filter_filter (self, inbuf, inlen, prespace, outbuf, outlen, outprespace);
}

void
g_mime_filter_complete (GMimeFilter *self, gchar *inbuf, gsize inlen, gsize prespace, gchar **outbuf, gsize *outlen,
                        gsize *outprespace)
{
  camel_mime_filter_complete (self, inbuf, inlen, prespace, outbuf, outlen, outprespace);
}

/* Returns the part of `haystack` that starts with `needle`. */
gchar *
camel_strstrcase (const gchar *haystack, const gchar *needle)
{
  for (; *haystack != '\0'; haystack++) {
    if (g_ascii_strncasecmp (haystack, needle, strlen (needle)) == 0)
      return (gchar *) haystack;
  }

  return NULL;
}

/* Returns the pooled copy of `string`, which the pool takes over when `own` is set. */
const gchar *
camel_pstring_add (gchar *string, gboolean own)
{
  static GHashTable *pool;
  const gchar *pooled;

  if (pool == NULL)
    pool = g_hash_table_new (g_str_hash, g_str_equal);

  pooled = g_hash_table_lookup (pool, string);
  if (pooled == NULL) {
    gchar *added = own ? string : g_strdup (string);

    g_hash_table_add (pool, added);
    return added;
  }

  if (own)
    g_free (string);
  return pooled;
}

/* Returns `string` quoted, in a block that only the library can release. */
gchar *
camel_db_sqlize_string (const gchar *string)
{
  static gchar *block;

  g_free (block);
  block = g_strdup_printf ("%8s'%s'", "", string);
  return block + 8;
}

typedef struct _CamelHeaderAddress CamelHeaderAddress;

struct _CamelHeaderAddress {
  CamelHeaderAddress *next;
  CamelHeaderAddress *members;
  gchar *name;
  guint refcount;
};

void camel_header_address_list_clear (CamelHeaderAddress **addrlistp);

static CamelHeaderAddress *
camel_header_address_ref (CamelHeaderAddress *address)
{
  address->refcount++;
  return address;
}

static void
camel_header_address_unref (CamelHeaderAddress *address)
{
  if (--address->refcount > 0)
    return;
  camel_header_address_list_clear (&address->members);
  g_free (address->name);
  g_free (address);
}

G_DEFINE_BOXED_TYPE (CamelHeaderAddress, camel_header_address, camel_header_address_ref, camel_header_address_unref)

CamelHeaderAddress *
camel_header_address_new_name (const gchar *name)
{
  CamelHeaderAddress *address = g_new0 (CamelHeaderAddress, 1);

  address->name = g_strdup (name);
  address->refcount = 1;
  return address;
}

/* Adds the list that starts with the first of `addrs`, which the list takes over. */
void
camel_header_address_list_append_list (CamelHeaderAddress **addrlistp, CamelHeaderAddress **addrs)
{
  CamelHeaderAddress *last = *addrlistp;

  if (last == NULL) {
    *addrlistp = *addrs;
    return;
  }

  while (last->next != NULL)
    last = last->next;
  last->next = *addrs;
}

/* Adds `addr`, which the list takes over. */
void
camel_header_address_list_append (CamelHeaderAddress **addrlistp, CamelHeaderAddress *addr)
{
  camel_header_address_list_append_list (addrlistp, &addr);
}

/* Releases every address of the list. */
void
camel_header_address_list_clear (CamelHeaderAddress **addrlistp)
{
  CamelHeaderAddress *address = *addrlistp;

  while (address != NULL) {
    CamelHeaderAddress *next = address->next;

    address->next = NULL;
    camel_header_address_unref (address);
    address = next;
  }

  *addrlistp = NULL;
}

/* Adds `member`, which the group takes over. */
void
camel_header_address_add_member (CamelHeaderAddress *address, CamelHeaderAddress *member)
{
  camel_header_address_list_append (&address->members, member);
}

/* Joins the names of the addresses from `address` on, each followed by its members. */
gchar *
camel_header_address_format (CamelHeaderAddress *address)
{
  GString *text = g_string_new (NULL);

  for (; address != NULL; address = address->next) {
    g_string_append (text, address->name);
    if (address->members != NULL) {
      g_autofree gchar *members = camel_header_address_format (address->members);

      g_string_append_printf (text, " (%s)", members);
    }
    if (address->next != NULL)
      g_string_append (text, ", ");
  }

  return g_string_free (text, FALSE);
}

typedef struct {
  GObject parent_instance;
  GFile *file;
  GByteArray *buffer;
  gboolean owner;
} GMimeStream;

typedef struct {
  GObjectClass parent_class;
} GMimeStreamClass;

G_DEFINE_TYPE (GMimeStream, g_mime_stream, G_TYPE_OBJECT)

static void
g_mime_stream_finalize (GObject *object)
{
  GMimeStream *stream = (GMimeStream *) object;

  if (stream->owner) {
    g_clear_object (&stream->file);
    g_clear_pointer (&stream->buffer, g_byte_array_unref);
  }

  G_OBJECT_CLASS (g_mime_stream_parent_class)->finalize (object);
}

static void
g_mime_stream_class_init (GMimeStreamClass *klass)
{
  G_OBJECT_CLASS (klass)->finalize = g_mime_stream_finalize;
}

static void
g_mime_stream_init (GMimeStream *stream)
{
  stream->owner = TRUE;
}

/* Returns a stream that takes over `file`. */
GMimeStream *
g_mime_stream_gio_new (GFile *file)
{
  GMimeStream *stream = g_object_new (g_mime_stream_get_type (), NULL);

  stream->file = file;
  return stream;
}

GMimeStream *
g_mime_stream_gio_new_with_bounds (GFile *file, gint64 start, gint64 end)
{
  (void) start;
  (void) end;
  return g_mime_stream_gio_new (file);
}

/* Returns a stream that takes over `array`. */
GMimeStream *
g_mime_stream_mem_new_with_byte_array (GByteArray *array)
{
  GMimeStream *stream = g_object_new (g_mime_stream_get_type (), NULL);

  stream->buffer = array;
  return stream;
}

/* Makes the stream read `array`, which it releases only once it is made the owner. */
void
g_mime_stream_mem_set_byte_array (GMimeStream *stream, GByteArray *array)
{
  if (stream->owner)
    g_clear_pointer (&stream->buffer, g_byte_array_unref);
  stream->buffer = array;
  stream->owner = FALSE;
}

void
g_mime_stream_mem_set_owner (GMimeStream *stream, gboolean owner)
{
  stream->owner = owner;
}

guint
g_mime_stream_length (GMimeStream *stream)
{
  return stream->buffer->len;
}

/* Returns the first certificate of a list, which the list keeps. */
GObject *
g_mime_certificate_list_get_certificate (void)
{
  static GObject *certificate;

  if (certificate == NULL)
    certificate = G_OBJECT (g_simple_action_new ("certificate", NULL));

  return certificate;
}

/* Returns the encoded value of a name, which the name keeps. */
GBytes *
gcr_general_name_get_value_raw (void)
{
  static GBytes *raw;

  if (raw == NULL)
    raw = g_bytes_new ("raw", 3);

  return raw;
}

static GBytes *
uhm_message_get_part (guint index)
{
  static GBytes *parts[4];

  if (parts[index] == NULL)
    parts[index] = g_bytes_new ("part", 4);

  return parts[index];
}

GBytes *
uhm_message_get_request_body (void)
{
  return uhm_message_get_part (0);
}

GBytes *
uhm_message_get_request_headers (void)
{
  return uhm_message_get_part (1);
}

GBytes *
uhm_message_get_response_body (void)
{
  return uhm_message_get_part (2);
}

GBytes *
uhm_message_get_response_headers (void)
{
  return uhm_message_get_part (3);
}

/* Returns the address of the message, which the message keeps. */
GUri *
uhm_message_get_uri (void)
{
  static GUri *uri;

  if (uri == NULL)
    uri = g_uri_parse ("http://127.0.0.1/a", G_URI_FLAGS_NONE, NULL);

  return uri;
}

/* Gives the nodes that read from a pad, which their graph keeps, and the names of their pads in the block of the array. */
gint
gegl_node_get_consumers (GObject ***nodes, const gchar ***pads)
{
  static GObject *consumers[3];
  const gsize names = 3 * sizeof (gchar *);
  gchar **block = g_malloc (names + sizeof "input" + sizeof "aux");

  if (consumers[0] == NULL) {
    consumers[0] = G_OBJECT (g_simple_action_new ("crop", NULL));
    consumers[1] = G_OBJECT (g_simple_action_new ("over", NULL));
  }

  block[0] = strcpy ((gchar *) block + names, "input");
  block[1] = strcpy (block[0] + sizeof "input", "aux");
  block[2] = NULL;

  *nodes = g_memdup2 (consumers, sizeof consumers);
  *pads = (const gchar **) block;
  return 2;
}

/* Returns the buffer of a processor, which the node it renders keeps. */
GObject *
gegl_processor_get_buffer (void)
{
  static GObject *buffer;

  if (buffer == NULL)
    buffer = G_OBJECT (g_simple_action_new ("buffer", NULL));

  return buffer;
}

static GParamSpec *declared;

/* Declares a value of the store, which takes over `pspec`. */
void
gegl_metadata_store_declare (GParamSpec *pspec)
{
  g_clear_pointer (&declared, g_param_spec_unref);
  declared = pspec;
}

const gchar *
gegl_metadata_store_get_declared (void)
{
  return declared->name;
}

/* Saves with `formatter_asset`, which the call takes over. */
gboolean
ges_timeline_save_to_uri (GObject *formatter_asset)
{
  if (formatter_asset != NULL)
    g_object_unref (formatter_asset);

  return TRUE;
}

static GObject *pad;

/* Returns the pad of a track with a reference for the caller. */
GObject *
ges_timeline_get_pad_for_track (void)
{
  if (pad == NULL)
    pad = G_OBJECT (g_simple_action_new ("pad", NULL));

  return g_object_ref (pad);
}

/* Drops the reference that the timeline has on the pad. */
void
ges_timeline_remove_pad (void)
{
  g_clear_object (&pad);
}

/* Returns `text`, changed in place. */
gchar *
gda_alphanum_to_text (gchar *text)
{
  *text = g_ascii_toupper (*text);
  return text;
}

/* Returns `str`, changed in place. */
gchar *
gda_sql_identifier_prepare_for_compare (gchar *str)
{
  *str = g_ascii_tolower (*str);
  return str;
}

/* A part of a parsed statement. */
typedef struct {
  gchar *name;
} GdaSqlPart;

GdaSqlPart *
gda_sql_part_new (const gchar *name)
{
  GdaSqlPart *part = g_new0 (GdaSqlPart, 1);

  part->name = g_strdup (name);
  return part;
}

static GdaSqlPart *
gda_sql_part_copy (GdaSqlPart *part)
{
  return gda_sql_part_new (part->name);
}

static void
gda_sql_part_free (GdaSqlPart *part)
{
  g_free (part->name);
  g_free (part);
}

G_DEFINE_BOXED_TYPE (GdaSqlPart, gda_sql_part, gda_sql_part_copy, gda_sql_part_free)

gchar *
gda_sql_part_get_name (GdaSqlPart *part)
{
  return g_strdup (part->name);
}

/* Defines a function that returns a part the library keeps. */
#define KEEP_PART(function)                  \
  GdaSqlPart *function (void)                \
  {                                          \
    static GdaSqlPart *kept;                 \
                                             \
    if (kept == NULL)                        \
      kept = gda_sql_part_new (#function);   \
                                             \
    return kept;                             \
  }

KEEP_PART (gda_connection_internal_get_provider_data_error)
KEEP_PART (gda_set_group_get_node)
KEEP_PART (gda_set_group_get_source)
KEEP_PART (gda_sql_statement_get_contents_infos)

static GString *taken;

/* Returns the text of everything that the library took over since the last call. */
gchar *
gda_get_taken (void)
{
  return g_string_free_and_steal (g_steal_pointer (&taken));
}

static void
take_text (const gchar *text)
{
  if (taken == NULL)
    taken = g_string_new (NULL);

  g_string_append (taken, text);
}

static void
take_value (GValue *value)
{
  take_text (g_value_get_string (value));
  g_value_unset (value);
  g_free (value);
}

static void
take_part (GdaSqlPart *part)
{
  take_text (part->name);
  gda_sql_part_free (part);
}

/* Defines a function that takes over its argument. */
#define TAKE(function, type, take) \
  void function (type *argument)   \
  {                                \
    take (argument);               \
  }

TAKE (gda_sql_field_take_name, GValue, take_value)
TAKE (gda_sql_function_take_name, GValue, take_value)
TAKE (gda_sql_select_field_take_alias, GValue, take_value)
TAKE (gda_sql_select_field_take_star_value, GValue, take_value)
TAKE (gda_sql_select_target_take_alias, GValue, take_value)
TAKE (gda_sql_select_target_take_table_name, GValue, take_value)
TAKE (gda_sql_statement_delete_take_table_name, GValue, take_value)
TAKE (gda_sql_statement_insert_take_on_conflict, GValue, take_value)
TAKE (gda_sql_statement_insert_take_table_name, GValue, take_value)
TAKE (gda_sql_statement_update_take_on_conflict, GValue, take_value)
TAKE (gda_sql_statement_update_take_table_name, GValue, take_value)
TAKE (gda_sql_table_take_name, GValue, take_value)
TAKE (gda_tree_node_set_node_attribute, GValue, take_value)

TAKE (gda_sql_expr_take_select, GdaSqlPart, take_part)
TAKE (gda_sql_select_field_take_expr, GdaSqlPart, take_part)
TAKE (gda_sql_select_from_take_new_join, GdaSqlPart, take_part)
TAKE (gda_sql_select_from_take_new_target, GdaSqlPart, take_part)
TAKE (gda_sql_select_target_take_select, GdaSqlPart, take_part)
TAKE (gda_sql_statement_compound_take_stmt, GdaSqlPart, take_part)
TAKE (gda_sql_statement_delete_take_condition, GdaSqlPart, take_part)
TAKE (gda_sql_statement_insert_take_select, GdaSqlPart, take_part)
TAKE (gda_sql_statement_select_take_distinct, GdaSqlPart, take_part)
TAKE (gda_sql_statement_select_take_from, GdaSqlPart, take_part)
TAKE (gda_sql_statement_select_take_having_cond, GdaSqlPart, take_part)
TAKE (gda_sql_statement_select_take_where_cond, GdaSqlPart, take_part)
TAKE (gda_sql_statement_update_take_condition, GdaSqlPart, take_part)

static void
take_parts (GSList *parts)
{
  g_slist_free_full (parts, (GDestroyNotify) take_part);
}

TAKE (gda_sql_function_take_args_list, GSList, take_parts)
TAKE (gda_sql_statement_insert_take_1_values_list, GSList, take_parts)
TAKE (gda_sql_statement_insert_take_fields_list, GSList, take_parts)
TAKE (gda_sql_statement_select_take_expr_list, GSList, take_parts)
TAKE (gda_sql_statement_select_take_group_by, GSList, take_parts)
TAKE (gda_sql_statement_select_take_order_by, GSList, take_parts)
TAKE (gda_sql_statement_unknown_take_expressions, GSList, take_parts)

void
gda_server_operation_create_table_arg_set_fkey_refs (GList *refs)
{
  g_list_free_full (refs, (GDestroyNotify) take_part);
}

void
gda_sql_statement_select_take_limits (GdaSqlPart *count, GdaSqlPart *offset)
{
  take_part (count);
  take_part (offset);
}

void
gda_sql_statement_update_take_set_value (GValue *fname, GdaSqlPart *expr)
{
  take_value (fname);
  take_part (expr);
}

void
gda_text_take_string (gchar *str)
{
  take_text (str);
  g_free (str);
}

void
gda_db_fkey_set_field (gchar *field, gchar *reffield)
{
  gda_text_take_string (field);
  gda_text_take_string (reffield);
}

void
gda_binary_take_data (gchar *val, glong size)
{
  g_autofree gchar *text = g_strndup (val, size);

  take_text (text);
  g_free (val);
}
