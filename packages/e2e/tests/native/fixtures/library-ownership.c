#include <gio/gio.h>
#include <string.h>

/* The functions of Camel, GMime, gcr, uhttpmock, GEGL and GStreamer Editing Services whose published definition the code
 * generator corrects, with the ownership their libraries give each value. */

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

void
camel_mime_filter_filter (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out,
                          gsize *outlen, gsize *outprespace)
{
  ((CamelMimeFilterClass *) G_OBJECT_GET_CLASS (self))->filter (self, in, len, prespace, out, outlen, outprespace);
}

void
camel_mime_filter_complete (CamelMimeFilter *self, const gchar *in, gsize len, gsize prespace, gchar **out,
                            gsize *outlen, gsize *outprespace)
{
  ((CamelMimeFilterClass *) G_OBJECT_GET_CLASS (self))->complete (self, in, len, prespace, out, outlen, outprespace);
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
