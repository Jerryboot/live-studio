// The Mac version of hear.cs: turns speech into words on this computer. Sound comes in on standard input (16 kHz, one channel, 32-bit float);
// words go out one line at a time: "ready", then "p <words so far>" while someone speaks and "f <words>" when they pause.
// Uses sherpa-onnx (Apache 2.0) from the same folder. Nothing is sent anywhere.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "sherpa-onnx/c-api/c-api.h"
#define TAIL 20800 // the last 1.3 seconds
static void line(const char *k, const char *t) { while (*t == ' ') t++; size_t n = strlen(t); while (n && t[n - 1] == ' ') n--; printf("%s ", k); for (size_t i = 0; i < n; i++) putchar(t[i] == '\n' ? ' ' : t[i]); putchar('\n'); fflush(stdout); }
int main(int argc, char **argv) {
  const char *name[4] = {"encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"}; static char f[4][4096];
  for (int i = 0; i < 4; i++) { snprintf(f[i], sizeof f[i], "%s/%s", argc > 1 ? argv[1] : ".", name[i]); if (access(f[i], R_OK)) { puts("error The speech files are missing."); return 1; } }
  SherpaOnnxOnlineRecognizerConfig c; memset(&c, 0, sizeof c);
  c.feat_config.sample_rate = 16000; c.feat_config.feature_dim = 80;
  c.model_config.transducer.encoder = f[0]; c.model_config.transducer.decoder = f[1]; c.model_config.transducer.joiner = f[2]; c.model_config.tokens = f[3];
  c.model_config.num_threads = 1; c.model_config.provider = "cpu"; c.decoding_method = "greedy_search"; c.max_active_paths = 4;
  c.enable_endpoint = 1; c.rule1_min_trailing_silence = 2.4f; c.rule2_min_trailing_silence = 1.6f; c.rule3_min_utterance_length = 1e9f;
  const SherpaOnnxOnlineRecognizer *r = SherpaOnnxCreateOnlineRecognizer(&c); if (!r) { puts("error The speech engine could not start"); return 1; }
  const SherpaOnnxOnlineStream *s = SherpaOnnxCreateOnlineStream(r); puts("ready"); fflush(stdout);
  static float x[3200], tail[TAIL]; size_t have = 0; ssize_t n; char *last = strdup("");
  while ((n = read(0, (char *)x + have, sizeof x - have)) > 0) {
    have += (size_t)n; size_t k = have / 4; if (k < 800) continue;
    SherpaOnnxOnlineStreamAcceptWaveform(s, 16000, x, (int32_t)k); memmove(tail, tail + k, (TAIL - k) * 4); memcpy(tail + TAIL - k, x, k * 4);
    memmove(x, x + k, have - k * 4); have -= k * 4;
    while (SherpaOnnxIsOnlineStreamReady(r, s)) SherpaOnnxDecodeOnlineStream(r, s);
    const SherpaOnnxOnlineRecognizerResult *q = SherpaOnnxGetOnlineStreamResult(r, s); const char *t = q->text; while (*t == ' ') t++;
    if (SherpaOnnxOnlineStreamIsEndpoint(r, s)) {
      if (*t) line("f", t);
      free(last); last = strdup("");
      // A new sentence starts with the sound just heard, which may hold the start of the next word.
      SherpaOnnxDestroyOnlineStream(s); s = SherpaOnnxCreateOnlineStream(r); SherpaOnnxOnlineStreamAcceptWaveform(s, 16000, tail, TAIL);
    } else if (strcmp(t, last)) { line("p", t); free(last); last = strdup(t); }
    SherpaOnnxDestroyOnlineRecognizerResult(q);
  }
  return 0;
}
