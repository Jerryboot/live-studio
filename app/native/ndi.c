// NDI bridge for Live Studio on a Mac. Does the same job as ndi.cs on Windows.
//   ndi find <library>                      prints the list of sources (JSON) whenever it changes
//   ndi recv <library> <low|full> <token>   source name is the first line on stdin; prints "port N"
// Frames go to the studio over a loopback-only connection. The process ends when stdin closes.
#include <arpa/inet.h>
#include <dispatch/dispatch.h>
#include <dlfcn.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

typedef struct { const char *name, *url; } Source;
typedef struct { bool local; const char *groups, *ips; } FindCreate;
typedef struct { Source source; int color, bandwidth; bool fields; const char *name; } RecvCreate;
typedef struct { int w, h, fourcc, fpsN, fpsD; float aspect; int format; int64_t timecode; uint8_t *data; int stride; const char *meta; int64_t timestamp; } Video;
typedef struct { int rate, channels, samples; int64_t timecode; int fourcc; uint8_t *data; int stride; const char *meta; int64_t timestamp; } Audio;

enum { UYVY = 0x59565955, UYVA = 0x41565955, BGRA = 0x41524742, BGRX = 0x58524742 };

static void *lib, *finder;
static const Source *(*findGet)(void *, uint32_t *);
static bool (*findWait)(void *, uint32_t);

static void die(const char *why) { printf("error %s\n", why); fflush(stdout); exit(1); }
static void *fn(const char *n) { void *p = dlsym(lib, n); if (!p) die("This NDI version is too old"); return p; }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

static void openFinder(void) {
  FindCreate c = { .local = true };
  finder = ((void *(*)(const FindCreate *))fn("NDIlib_find_create_v2"))(&c);
  if (!finder) die("NDI could not search the network");
  findWait = fn("NDIlib_find_wait_for_sources");
  findGet = fn("NDIlib_find_get_current_sources");
}

static void find(void) {
  openFinder();
  char *last = NULL;
  for (;;) {
    uint32_t n = 0; const Source *s = findGet(finder, &n);
    char *line; size_t size; FILE *f = open_memstream(&line, &size);
    fputc('[', f);
    for (uint32_t i = 0; i < n; i++) {
      fputs(i ? ",\"" : "\"", f);
      for (const unsigned char *c = (const unsigned char *)(s[i].name ? s[i].name : ""); *c; c++)
        if (*c == '"' || *c == '\\') fprintf(f, "\\%c", *c); else if (*c < 32) fprintf(f, "\\u%04x", *c); else fputc(*c, f);
      fputc('"', f);
    }
    fputc(']', f); fclose(f);
    if (!last || strcmp(line, last)) { puts(line); fflush(stdout); free(last); last = line; } else free(line);
    findWait(finder, 1000); usleep(50000);
  }
}

// ---------- receiving ----------
typedef struct Msg { int32_t head[8]; uint8_t *body; int len, room; struct Msg *next; } Msg;
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t bell = PTHREAD_COND_INITIALIZER;
static Msg pics[3], *fresh = &pics[0], *spare = &pics[1], *back = &pics[2];
static bool ready;
static Msg *sound, **soundEnd = &sound; static int sounds;

static void head(Msg *m, int type, int len, int a, int b, int c, int d, int e) {
  if (m->room < len) { free(m->body); m->body = malloc(len); if (!m->body) die("Out of memory"); m->room = len; }
  m->len = len;
  int32_t h[8] = { 0x3149444E, type, len, a, b, c, d, e }; memcpy(m->head, h, 32);
}
static void drop(Msg *m) { while (m) { Msg *n = m->next; free(m->body); free(m); m = n; } }
static Msg *takeSound(void) { Msg *m = sound; sound = NULL; soundEnd = &sound; sounds = 0; return m; }

/// Two UYVY rows to two rows of Y and one shared row of UV (NV12).
static void rows(const uint8_t *restrict s, int stride, uint8_t *restrict y, int w, uint8_t *restrict uv) {
  const uint8_t *s2 = s + stride; uint8_t *y2 = y + w;
  for (int x = 0; x < w; x++) y[x] = s[x * 2 + 1];
  for (int x = 0; x < w; x++) y2[x] = s2[x * 2 + 1];
  for (int x = 0; x < w; x++) uv[x] = (uint8_t)((s[x * 2] + s2[x * 2] + 1) >> 1);
}

static void takeVideo(const Video *v) {
  int w = v->w & ~1, h = v->h & ~1, stride = v->stride; const uint8_t *src = v->data; Msg *m = back;
  if (!src || w < 2 || h < 2) return;
  if (v->fourcc == UYVY || v->fourcc == UYVA) {
    head(m, 1, w * h * 3 / 2, w, h, 0, v->fpsN, v->fpsD);
    uint8_t *dst = m->body; int pairs = h / 2;
    dispatch_apply(16, dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^(size_t part) { // 16 bands
      for (int y = (int)(pairs * part / 16); y < (int)(pairs * (part + 1) / 16); y++) rows(src + (long)y * 2 * stride, stride, dst + (long)y * 2 * w, w, dst + (long)w * h + (long)y * w);
    });
  } else if (v->fourcc == BGRA || v->fourcc == BGRX) {
    head(m, 1, w * h * 4, w, h, v->fourcc == BGRA ? 1 : 2, v->fpsN, v->fpsD);
    for (int y = 0; y < h; y++) memcpy(m->body + (long)y * w * 4, src + (long)y * stride, (size_t)w * 4);
  } else return;
  pthread_mutex_lock(&gate); back = fresh; fresh = m; ready = true; pthread_cond_signal(&bell); pthread_mutex_unlock(&gate); // only the newest picture is kept
}

static void takeAudio(const Audio *a) {
  if (!a->data || a->samples <= 0 || a->channels <= 0) return;
  int ch = a->channels < 2 ? a->channels : 2, n = a->samples * 4;
  Msg *m = calloc(1, sizeof *m); if (!m) return;
  head(m, 2, n * ch, a->rate, ch, a->samples, 0, 0);
  for (int i = 0; i < ch; i++) memcpy(m->body + i * n, a->data + (long)i * a->stride, n);
  pthread_mutex_lock(&gate);
  *soundEnd = m; soundEnd = &m->next; sounds++;
  if (sounds > 50) { Msg *old = sound; sound = old->next; old->next = NULL; drop(old); sounds--; }
  pthread_cond_signal(&bell); pthread_mutex_unlock(&gate);
}

static bool put(int s, const void *p, size_t n) {
  for (const char *c = p; n;) { ssize_t r = send(s, c, n, 0); if (r <= 0) return false; c += r; n -= (size_t)r; }
  return true;
}
static bool putMsg(int s, const Msg *m) { return put(s, m->head, 32) && (!m->len || put(s, m->body, (size_t)m->len)); }
#define TEXT(s, t) put(s, t, sizeof(t) - 1)

typedef struct { int sock; const char *token; } Door;
static void *serve(void *arg) {
  Door *d = arg; char want[300]; snprintf(want, sizeof want, "GET /%s ", d->token);
  for (;;) {
    int s = accept(d->sock, NULL, NULL); if (s < 0) continue;
    int one = 1, big = 1 << 22; struct timeval wait = { .tv_sec = 3 };
    setsockopt(s, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one); setsockopt(s, SOL_SOCKET, SO_SNDBUF, &big, sizeof big); setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof wait);
    char q[8193]; int n = 0;
    while (n < 8192 && recv(s, q + n, 1, 0) == 1) { n++; if (n >= 4 && !memcmp(q + n - 4, "\r\n\r\n", 4)) break; }
    q[n] = 0;
    if (strncmp(q, want, strlen(want))) { TEXT(s, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); close(s); continue; }
    bool ok = TEXT(s, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n");
    pthread_mutex_lock(&gate); drop(takeSound()); pthread_mutex_unlock(&gate);
    while (ok) {
      Msg *pic = NULL, *list; bool idle = false;
      pthread_mutex_lock(&gate);
      if (!ready && !sound) { struct timespec t; clock_gettime(CLOCK_REALTIME, &t); t.tv_sec++; idle = pthread_cond_timedwait(&bell, &gate, &t) != 0 && !ready && !sound; }
      list = takeSound();
      if (ready) { pic = fresh; fresh = spare; ready = false; }
      pthread_mutex_unlock(&gate);
      if (idle) { Msg m = { 0 }; head(&m, 3, 0, 0, 0, 0, 0, 0); ok = putMsg(s, &m); }
      for (Msg *m = list; m && ok; m = m->next) ok = putMsg(s, m);
      drop(list);
      if (pic) { ok = ok && putMsg(s, pic); pthread_mutex_lock(&gate); spare = pic; pthread_mutex_unlock(&gate); }
    }
    close(s);
  }
  return NULL;
}

static void receive(const char *wanted, bool low, const char *token) {
  static Door d; struct sockaddr_in a = { .sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK) }; socklen_t len = sizeof a;
  d.token = token; d.sock = socket(AF_INET, SOCK_STREAM, 0);
  if (d.sock < 0 || bind(d.sock, (struct sockaddr *)&a, len) || listen(d.sock, 1) || getsockname(d.sock, (struct sockaddr *)&a, &len)) die("The NDI receiver could not start");
  printf("port %d\n", ntohs(a.sin_port)); fflush(stdout);
  pthread_t t; pthread_create(&t, NULL, serve, &d);

  openFinder();
  int (*capture)(void *, Video *, Audio *, void *, uint32_t) = fn("NDIlib_recv_capture_v3");
  void (*freeV)(void *, const Video *) = fn("NDIlib_recv_free_video_v2");
  void (*freeA)(void *, const Audio *) = fn("NDIlib_recv_free_audio_v3");
  void (*destroy)(void *) = fn("NDIlib_recv_destroy");
  void *(*create)(const RecvCreate *) = fn("NDIlib_recv_create_v3");
  for (;;) {
    char *url = NULL;
    while (!url) {
      uint32_t n = 0; const Source *s = findGet(finder, &n);
      for (uint32_t i = 0; i < n; i++) if (s[i].name && !strcmp(s[i].name, wanted)) { url = strdup(s[i].url ? s[i].url : ""); break; }
      if (!url) { findWait(finder, 500); usleep(20000); }
    }
    RecvCreate c = { .source = { wanted, url }, .color = 1, .bandwidth = low ? 0 : 100, .fields = false, .name = "Live Studio" }; // UYVY, or BGRA when there is transparency
    void *r = create(&c); if (!r) die("NDI could not open this source");
    // After five silent seconds, look the source up again: it may be back at another address.
    for (double last = now(); now() - last < 5;) {
      Video v = { 0 }; Audio s = { 0 };
      int k = capture(r, &v, &s, NULL, 500);
      if (k == 1) { last = now(); takeVideo(&v); freeV(r, &v); }
      else if (k == 2) { last = now(); takeAudio(&s); freeA(r, &s); }
    }
    destroy(r); free(url);
  }
}

static void *watch(void *unused) { (void)unused; char b[256]; while (read(0, b, sizeof b) > 0) {} _exit(0); }

int main(int n, char **a) {
  bool recv = n > 1 && !strcmp(a[1], "recv");
  if (n < 3 || (recv && n < 5)) return 64;
  signal(SIGPIPE, SIG_IGN);
  static char wanted[1024];
  if (recv) { size_t i = 0; char c; while (i < sizeof wanted - 1 && read(0, &c, 1) == 1 && c != '\n') if (c != '\r') wanted[i++] = c; }
  pthread_t t; pthread_create(&t, NULL, watch, NULL);
  lib = dlopen(a[2], RTLD_NOW | RTLD_LOCAL);
  if (!lib) die("The NDI runtime could not be loaded");
  if (!((bool (*)(void))fn("NDIlib_initialize"))()) die("NDI cannot run on this processor");
  if (recv) receive(wanted, !strcmp(a[3], "low"), a[4]); else find();
  return 0;
}
