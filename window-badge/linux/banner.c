// Coral CLAUDE banner at the top centre of Claude desktop windows (Linux, X11/XWayland).
// The app is not changed: this is a separate small click-through window that the
// window manager keeps above its Claude window (WM_TRANSIENT_FOR). An earlier
// version drew a child window inside Claude's own window; Claude's GPU frames
// painted over it, which made it blink.
//
// While Claude has another model at work (multimodel/status writes one JSON file
// per run to $XDG_RUNTIME_DIR/multimodel), a green segment beside the banner names
// it: "⇄ CODEX · medium · task", with "+N" for further runs. Each change is
// printed on standard output, which the user service sends to the journal.
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/Xatom.h>
#include <X11/extensions/shape.h>
#include <cairo/cairo-xlib.h>
#include <dirent.h>
#include <errno.h>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>

#define HEIGHT 24
#define TOP 10
#define RUNS_EVERY_MS 2000 // how often the multi-model folder is read
#define GAP 6              // between the coral banner and the green segment
#define COMPACT 240        // the coral banner's width while a segment shows
#define MAX_WIDTH 760      // the whole window, segment included
#define BG 0.149, 0.149, 0.141 // #262624, Claude's dark background, inside both boxes

typedef struct { Window parent, window; int width, coral, x, y, mapped; char drawn[720]; } Banner;

// The live runs: the oldest one's words, and how many more there are.
static char runs_text[704];
static int runs_more;
static char runs_key[720]; // both together, to tell when a repaint is due

static int ignore_error(Display *d, XErrorEvent *e) {
    (void)d; (void)e;
    return 0; // A window may close between listing and drawing.
}

// Eight-ray spark, drawn as lines so it does not depend on font coverage.
static void spark(cairo_t *c, double x, double y, double r) {
    cairo_set_line_width(c, 1.8);
    cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
    for (int i = 0; i < 4; i++) {
        double a = i * M_PI / 4;
        cairo_move_to(c, x - r * cos(a), y - r * sin(a));
        cairo_line_to(c, x + r * cos(a), y + r * sin(a));
    }
    cairo_stroke(c);
}

// The ⇄ mark, 12 px wide, drawn as lines for the same reason.
static void arrows(cairo_t *c, double x, double y) {
    cairo_set_line_width(c, 1.6);
    cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
    cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND);
    double w = 12, h = 3, top = y - 3, bottom = y + 3;
    cairo_move_to(c, x, top); cairo_line_to(c, x + w, top);
    cairo_move_to(c, x + w - h, top - h); cairo_line_to(c, x + w, top); cairo_line_to(c, x + w - h, top + h);
    cairo_move_to(c, x + w, bottom); cairo_line_to(c, x, bottom);
    cairo_move_to(c, x + h, bottom - h); cairo_line_to(c, x, bottom); cairo_line_to(c, x + h, bottom + h);
    cairo_stroke(c);
}

// Replaces any byte that is not part of valid UTF-8 with '?', so cairo draws the rest.
static void utf8_clean(char *s) {
    unsigned char *p = (unsigned char *)s;
    while (*p) {
        int n = *p < 0x80 ? 0 : (*p & 0xE0) == 0xC0 ? 1 : (*p & 0xF0) == 0xE0 ? 2 : (*p & 0xF8) == 0xF0 ? 3 : -1;
        int ok = n >= 0;
        for (int i = 1; ok && i <= n; i++) ok = (p[i] & 0xC0) == 0x80;
        if (!ok) { *p++ = '?'; continue; }
        p += n + 1;
    }
}

// The string value of "key" in one of multimodel/status's one-line JSON files.
static void json_string(const char *json, const char *key, char *out, size_t size) {
    char pattern[32];
    snprintf(pattern, sizeof pattern, "\"%s\":\"", key);
    const char *p = strstr(json, pattern);
    size_t n = 0;
    if (p) {
        for (p += strlen(pattern); *p && *p != '"' && n + 1 < size; p++) {
            if (*p == '\\' && p[1]) {
                p++;
                if (*p == 'u') { for (int i = 0; i < 4 && p[1]; i++) p++; out[n++] = '?'; continue; }
                out[n++] = strchr("nrt", *p) ? ' ' : *p;
            } else {
                out[n++] = *p;
            }
        }
    }
    out[n] = 0;
    utf8_clean(out);
}

static long json_number(const char *json, const char *key) {
    char pattern[32];
    snprintf(pattern, sizeof pattern, "\"%s\":", key);
    const char *p = strstr(json, pattern);
    return p ? strtol(p + strlen(pattern), NULL, 10) : 0;
}

// Reads the multi-model folder; returns 1 when what the segment shows changed.
static int scan_runs(void) {
    const char *base = getenv("XDG_RUNTIME_DIR");
    char dir[512], best[sizeof runs_text] = "";
    snprintf(dir, sizeof dir, "%s/multimodel", base && *base ? base : "/tmp");
    long best_started = 0;
    int live = 0;
    DIR *folder = opendir(dir);
    if (folder) {
        struct dirent *entry;
        while ((entry = readdir(folder))) {
            char *end;
            long pid = strtol(entry->d_name, &end, 10);
            if (end == entry->d_name || strcmp(end, ".json") || pid <= 0) continue;
            if (kill((pid_t)pid, 0) && errno != EPERM) continue; // stale: its process is gone
            char path[800], json[2048];
            snprintf(path, sizeof path, "%s/%s", dir, entry->d_name);
            FILE *f = fopen(path, "r");
            if (!f) continue;
            size_t n = fread(json, 1, sizeof json - 1, f);
            fclose(f);
            json[n] = 0;
            char kind[64], model[128], effort[64], task[384];
            json_string(json, "kind", kind, sizeof kind);
            if (!*kind) continue;
            json_string(json, "model", model, sizeof model);
            json_string(json, "effort", effort, sizeof effort);
            json_string(json, "task", task, sizeof task);
            long started = json_number(json, "started");
            if (++live == 1 || started < best_started) {
                const char *detail = *effort && strcmp(effort, "-") ? effort : model;
                snprintf(best, sizeof best, "%s%s%s%s%s", kind, *detail ? " · " : "", detail, *task ? " · " : "", task);
                utf8_clean(best);
                best_started = started;
            }
        }
        closedir(folder);
    }
    char key[sizeof runs_key];
    snprintf(key, sizeof key, "%s|%d", best, live > 0 ? live - 1 : 0);
    if (!strcmp(key, runs_key)) return 0;
    snprintf(runs_text, sizeof runs_text, "%s", best);
    runs_more = live > 0 ? live - 1 : 0;
    snprintf(runs_key, sizeof runs_key, "%s", key);
    if (!*runs_text) printf("multimodel: none\n");
    else if (runs_more) printf("multimodel: ⇄ %s  +%d\n", runs_text, runs_more);
    else printf("multimodel: ⇄ %s\n", runs_text);
    return 1;
}

static long now_ms(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000L + t.tv_nsec / 1000000L;
}

static cairo_t *measure; // for text widths before a window exists

static void segment_font(cairo_t *c) {
    cairo_select_font_face(c, "Sans", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
    cairo_set_font_size(c, 12);
}

static double text_width(cairo_t *c, const char *text) {
    cairo_text_extents_t ext;
    cairo_text_extents(c, text, &ext);
    return ext.x_advance;
}

// Inside the green box: 10 px, the mark, 8 px, the words, "+N", 10 px.
static double segment_extra(void) { return 10 + 12 + 8 + 10; }

// The width the segment needs, at most `room`.
static int segment_width(int room) {
    char more[16] = "";
    if (runs_more) snprintf(more, sizeof more, "  +%d", runs_more);
    segment_font(measure);
    double need = segment_extra() + text_width(measure, runs_text) + text_width(measure, more);
    return need < room ? (int)ceil(need) : room;
}

// `text` cut with "…" until it fits in `room` pixels; `out` holds 4 bytes more than `text`.
static void fit(cairo_t *c, const char *text, double room, char *out, size_t size) {
    snprintf(out, size, "%s", text);
    size_t n = strlen(out);
    while (n > 0 && text_width(c, out) > room) {
        do n--; while (n > 0 && ((unsigned char)out[n] & 0xC0) == 0x80);
        memcpy(out + n, "\xE2\x80\xA6", 4); // "…" and its terminator
    }
}

static Visual *visual;   // 32-bit visual, so the gap between the boxes can be see-through
static Colormap colormap;

static void paint(Display *d, Banner *b) {
    cairo_surface_t *surface = cairo_xlib_surface_create(d, b->window, visual, b->width, HEIGHT);
    cairo_t *c = cairo_create(surface);
    cairo_set_operator(c, CAIRO_OPERATOR_SOURCE);
    cairo_set_source_rgba(c, 0, 0, 0, 0); // see-through between the boxes
    cairo_paint(c);
    cairo_set_operator(c, CAIRO_OPERATOR_OVER);
    // A solid dark fill, so the window title under the banner does not show through.
    cairo_set_source_rgb(c, BG);
    cairo_rectangle(c, 0, 0, b->coral, HEIGHT);
    cairo_fill(c);
    cairo_set_source_rgb(c, 0.851, 0.467, 0.341); // Claude coral, #D97757: outline, text and sparks
    cairo_set_line_width(c, 1.5);
    cairo_rectangle(c, 0.75, 0.75, b->coral - 1.5, HEIGHT - 1.5);
    cairo_stroke(c);
    cairo_select_font_face(c, "Sans", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
    cairo_set_font_size(c, 13);
    const char *label = "C L A U D E";
    cairo_text_extents_t ext;
    cairo_text_extents(c, label, &ext);
    cairo_move_to(c, (b->coral - ext.width) / 2 - ext.x_bearing, HEIGHT / 2.0 - ext.height / 2 - ext.y_bearing);
    cairo_show_text(c, label);
    for (int side = -1; side <= 1; side += 2)
        spark(c, b->coral / 2.0 + side * (ext.width / 2.0 + 14), HEIGHT / 2.0, 5.5);
    if (b->width > b->coral && *runs_text) {
        double x = b->coral + GAP, w = b->width - x;
        cairo_set_source_rgb(c, BG);
        cairo_rectangle(c, x, 0, w, HEIGHT);
        cairo_fill(c);
        cairo_set_source_rgb(c, 0.06, 0.62, 0.43); // Codex green, #0F9E6E: outline, mark and words
        cairo_set_line_width(c, 1.5);
        cairo_rectangle(c, x + 0.75, 0.75, w - 1.5, HEIGHT - 1.5);
        cairo_stroke(c);
        arrows(c, x + 10, HEIGHT / 2.0);
        segment_font(c);
        char more[16] = "", shown[sizeof runs_text + 4];
        if (runs_more) snprintf(more, sizeof more, "  +%d", runs_more);
        fit(c, runs_text, w - segment_extra() - text_width(c, more), shown, sizeof shown);
        cairo_font_extents_t font;
        cairo_font_extents(c, &font);
        cairo_move_to(c, x + 10 + 12 + 8, HEIGHT / 2.0 + (font.ascent - font.descent) / 2);
        cairo_show_text(c, shown);
        cairo_show_text(c, more);
    }
    cairo_destroy(c);
    cairo_surface_destroy(surface);
    snprintf(b->drawn, sizeof b->drawn, "%s", runs_key);
}

static Window create(Display *d, Window parent, int x, int y, int width) {
    Window root = DefaultRootWindow(d);
    XSetWindowAttributes attrs = {.background_pixel = 0, .border_pixel = 0, .colormap = colormap, .event_mask = ExposureMask};
    Window w = XCreateWindow(d, root, x, y, width, HEIGHT, 0, 32, InputOutput, visual, CWBackPixel | CWBorderPixel | CWColormap | CWEventMask, &attrs);
    XStoreName(d, w, "Claude top banner");
    XClassHint cls = {.res_name = "claude-top-banner", .res_class = "claude-top-banner"};
    XSetClassHint(d, w, &cls);
    XSetTransientForHint(d, w, parent); // stays above its Claude window, hides with it
    XWMHints hints = {.flags = InputHint, .input = False}; // never takes keyboard focus
    XSetWMHints(d, w, &hints);
    XSizeHints size = {.flags = USPosition | PPosition | PMinSize | PMaxSize, .x = x, .y = y,
                       .min_width = width, .max_width = width, .min_height = HEIGHT, .max_height = HEIGHT};
    XSetWMNormalHints(d, w, &size);
    long motif[5] = {2, 0, 0, 0, 0}; // no title bar or border
    Atom motif_atom = XInternAtom(d, "_MOTIF_WM_HINTS", False);
    XChangeProperty(d, w, motif_atom, motif_atom, 32, PropModeReplace, (unsigned char *)motif, 5);
    Atom type = XInternAtom(d, "_NET_WM_WINDOW_TYPE_UTILITY", False);
    XChangeProperty(d, w, XInternAtom(d, "_NET_WM_WINDOW_TYPE", False), XA_ATOM, 32, PropModeReplace, (unsigned char *)&type, 1);
    Atom state[2] = {XInternAtom(d, "_NET_WM_STATE_SKIP_TASKBAR", False), XInternAtom(d, "_NET_WM_STATE_SKIP_PAGER", False)};
    XChangeProperty(d, w, XInternAtom(d, "_NET_WM_STATE", False), XA_ATOM, 32, PropModeReplace, (unsigned char *)state, 2);
    XShapeCombineRectangles(d, w, ShapeInput, 0, 0, NULL, 0, ShapeSet, Unsorted); // clicks pass through
    return w;
}

int main(void) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    Display *d = XOpenDisplay(NULL);
    if (!d) return 1;
    int event, error;
    if (!XShapeQueryExtension(d, &event, &error)) return 1;
    XSetErrorHandler(ignore_error);
    Window root = DefaultRootWindow(d);
    XVisualInfo info;
    if (!XMatchVisualInfo(d, DefaultScreen(d), 32, TrueColor, &info)) return 1;
    visual = info.visual;
    colormap = XCreateColormap(d, root, visual, AllocNone);
    cairo_surface_t *scratch = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, 1, 1);
    measure = cairo_create(scratch);
    Atom list = XInternAtom(d, "_NET_CLIENT_LIST", False);
    Banner banners[64] = {0};
    scan_runs();
    long runs_read = now_ms();
    for (;;) {
        if (now_ms() - runs_read >= RUNS_EVERY_MS) { scan_runs(); runs_read = now_ms(); }
        Atom type; int format; unsigned long count, rest; unsigned char *data = NULL;
        if (XGetWindowProperty(d, root, list, 0, 65536, False, XA_WINDOW, &type, &format, &count, &rest, &data) == Success && type == XA_WINDOW) {
            Window *windows = (Window *)data;
            for (int i = 0; i < 64; i++) if (banners[i].parent) {
                unsigned long j = 0;
                while (j < count && windows[j] != banners[i].parent) j++;
                if (j == count) { XDestroyWindow(d, banners[i].window); banners[i] = (Banner){0}; }
            }
            for (unsigned long j = 0; j < count; j++) {
                Window parent = windows[j]; XClassHint cl = {0};
                if (!XGetClassHint(d, parent, &cl)) continue;
                int match = cl.res_class && !strcasecmp(cl.res_class, "com.anthropic.Claude");
                XFree(cl.res_class); XFree(cl.res_name);
                if (!match) continue;
                int i = 0;
                while (i < 64 && banners[i].parent != parent) i++;
                if (i == 64) { i = 0; while (i < 64 && banners[i].parent) i++; }
                if (i == 64) continue;
                Banner *b = &banners[i];
                XWindowAttributes a; int px, py; Window child;
                int visible = XGetWindowAttributes(d, parent, &a) && a.map_state == IsViewable &&
                    XTranslateCoordinates(d, parent, root, 0, 0, &px, &py, &child);
                int coral = visible ? a.width / 3 : 0; if (coral > 500) coral = 500;
                // Hidden or small windows (pop-ups, quick entry) get no banner.
                if (!visible || coral < 200 || a.height < 300) {
                    if (b->window && b->mapped) { XUnmapWindow(d, b->window); b->mapped = 0; }
                    continue;
                }
                int width = coral;
                if (*runs_text) {
                    if (coral > COMPACT) coral = COMPACT;
                    int limit = a.width - 40 < MAX_WIDTH ? a.width - 40 : MAX_WIDTH;
                    width = coral + GAP + segment_width(limit - coral - GAP);
                }
                int x = px + (a.width - width) / 2, y = py + TOP;
                if (b->window && (b->width != width || b->coral != coral)) { XDestroyWindow(d, b->window); b->window = 0; b->mapped = 0; }
                if (!b->window) {
                    b->parent = parent; b->width = width; b->coral = coral; b->x = x; b->y = y; b->drawn[0] = 0;
                    b->window = create(d, parent, x, y, width);
                }
                if (!b->mapped) { XMapWindow(d, b->window); XMoveWindow(d, b->window, x, y); b->mapped = 1; b->x = x; b->y = y; }
                else if (b->x != x || b->y != y) { XMoveWindow(d, b->window, x, y); b->x = x; b->y = y; }
                // Same size, new words: draw them now rather than wait for an Expose.
                if (b->mapped && *b->drawn && strcmp(b->drawn, runs_key)) paint(d, b);
            }
        }
        if (data) XFree(data);
        XFlush(d);
        // Follow window moves closely; repaint only when the server asks or the runs change.
        struct pollfd fd = {.fd = ConnectionNumber(d), .events = POLLIN};
        poll(&fd, 1, 120);
        while (XPending(d)) {
            XEvent ev; XNextEvent(d, &ev);
            if (ev.type != Expose || ev.xexpose.count) continue;
            for (int i = 0; i < 64; i++)
                if (banners[i].window == ev.xexpose.window) paint(d, &banners[i]);
        }
    }
}
