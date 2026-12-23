// A stand-in for the NDI runtime, used only by the automatic test. Sends a red picture and a 440 Hz tone.
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

typedef struct { const char *name, *url; } Source;
typedef struct { int w, h, fourcc, fpsN, fpsD; float aspect; int format; int64_t timecode; uint8_t *data; int stride; const char *meta; int64_t timestamp; } Video;
typedef struct { int rate, channels, samples; int64_t timecode; int fourcc; uint8_t *data; int stride; const char *meta; int64_t timestamp; } Audio;

static Source one = { "TEST-MAC (Red \"A\")", "127.0.0.1:5961" };
static int turn; static double phase;

bool NDIlib_initialize(void) { return true; }
void *NDIlib_find_create_v2(const void *c) { (void)c; return &one; }
bool NDIlib_find_wait_for_sources(void *f, uint32_t ms) { (void)f; usleep(ms * 200); return false; }
const Source *NDIlib_find_get_current_sources(void *f, uint32_t *n) { (void)f; *n = 1; return &one; }
void *NDIlib_recv_create_v3(const void *c) { (void)c; return &turn; }
void NDIlib_recv_destroy(void *r) { (void)r; }
int NDIlib_recv_capture_v3(void *r, Video *v, Audio *a, void *m, uint32_t ms) {
  (void)r; (void)m; (void)ms;
  if (turn++ % 2) {
    int n = 1600; float *p = malloc(n * 8);
    for (int i = 0; i < n; i++) { p[i] = p[n + i] = (float)(0.3 * sin(phase)); phase += 2 * M_PI * 440 / 48000; }
    *a = (Audio){ .rate = 48000, .channels = 2, .samples = n, .data = (uint8_t *)p, .stride = n * 4 };
    return 2;
  }
  usleep(33000);
  int w = 1280, h = 720; uint8_t *p = malloc((size_t)w * h * 2);
  for (int i = 0; i < w * h * 2; i += 4) { p[i] = 102; p[i + 1] = 63; p[i + 2] = 240; p[i + 3] = 63; }
  *v = (Video){ .w = w, .h = h, .fourcc = 0x59565955, .fpsN = 30, .fpsD = 1, .data = p, .stride = w * 2 };
  return 1;
}
void NDIlib_recv_free_video_v2(void *r, const Video *v) { (void)r; free(v->data); }
void NDIlib_recv_free_audio_v3(void *r, const Audio *a) { (void)r; free(a->data); }
