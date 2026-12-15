#include <glib.h>

typedef guintptr GstAnalyticsMtdType;

static const gchar *const object_detection = "object-detection";

const gchar *
gst_analytics_mtd_type_get_name(GstAnalyticsMtdType type)
{
    return type == 0 ? "ANY" : *(const gchar *const *)type;
}

GstAnalyticsMtdType
gst_analytics_od_mtd_get_mtd_type(void)
{
    return (GstAnalyticsMtdType)&object_detection;
}
