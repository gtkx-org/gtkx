#include <glib.h>

typedef enum {
  GST_JPEG_BIT_WRITER_OK,
  GST_JPEG_BIT_WRITER_INVALID_DATA,
  GST_JPEG_BIT_WRITER_NO_MORE_SPACE,
  GST_JPEG_BIT_WRITER_ERROR,
} GstJpegBitWriterResult;

/* Writes the segment into the `*size` bytes at `data` one byte at a time, and sets `*size` to the
 * bytes written, or to 0 when the segment does not fit. */
GstJpegBitWriterResult
gst_jpeg_bit_writer_restart_interval (guint16 interval, guint8 *data, guint *size)
{
  const guint8 segment[] = { 0xff, 0xdd, 0x00, 0x04, interval >> 8, interval & 0xff };
  guint capacity = *size;
  guint written;

  *size = 0;
  for (written = 0; written < G_N_ELEMENTS (segment); written++) {
    if (written == capacity)
      return GST_JPEG_BIT_WRITER_NO_MORE_SPACE;
    data[written] = segment[written];
  }

  *size = written;
  return GST_JPEG_BIT_WRITER_OK;
}
