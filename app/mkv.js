// Minimal live Matroska muxer: wraps already-encoded video/audio so FFmpeg can
// forward it with `-c copy` (nothing is ever encoded twice).
'use strict';

const SCALE_US = 100; // one timestamp tick = 100 microseconds

function size(n) {
  // 8-byte EBML length
  const b = Buffer.alloc(8);
  b.writeUInt32BE(0x01000000 + Math.floor(n / 2 ** 32), 0);
  b.writeUInt32BE(n >>> 0, 4);
  return b;
}
function el(idHex, ...body) {
  const data = Buffer.concat(body);
  return Buffer.concat([Buffer.from(idHex, 'hex'), size(data.length), data]);
}
function uint(idHex, n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(Math.round(n)));
  let i = 0;
  while (i < 7 && b[i] === 0) i++;
  return el(idHex, b.subarray(i));
}
function float(idHex, n) {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(n);
  return el(idHex, b);
}
const str = (idHex, s) => el(idHex, Buffer.from(s, 'utf8'));

const CODEC_ID = { av1: 'V_AV1', hevc: 'V_MPEGH/ISO/HEVC', h264: 'V_MPEG4/ISO/AVC' };

/** info: {codec,width,height,fps,videoDesc,audioDesc,sampleRate,channels} */
function header(info) {
  const video = el('ae',
    uint('d7', 1), uint('73c5', 1), uint('83', 1), uint('9c', 0),
    uint('23e383', 1e9 / info.fps),
    str('86', CODEC_ID[info.codec]),
    el('63a2', Buffer.from(info.videoDesc)),
    el('e0', uint('b0', info.width), uint('ba', info.height),
      // BT.709, limited range
      el('55b0', uint('55b1', 1), uint('55b9', 1), uint('55ba', 1), uint('55bb', 1))));
  const audio = el('ae',
    uint('d7', 2), uint('73c5', 2), uint('83', 2), uint('9c', 0),
    str('86', 'A_AAC'),
    el('63a2', Buffer.from(info.audioDesc)),
    el('e1', float('b5', info.sampleRate), uint('9f', info.channels)));
  return Buffer.concat([
    el('1a45dfa3', uint('4286', 1), uint('42f7', 1), uint('42f2', 4), uint('42f3', 8),
      str('4282', 'matroska'), uint('4287', 4), uint('4285', 2)),
    Buffer.from('18538067', 'hex'), Buffer.from('01ffffffffffffff', 'hex'), // unknown-length segment
    el('1549a966', uint('2ad7b1', SCALE_US * 1000), str('4d80', 'LiveStudio'), str('5741', 'LiveStudio')),
    el('1654ae6b', video, audio),
  ]);
}

/** track: 1 video, 2 audio. ts in microseconds. */
function block(track, tsUs, key, data) {
  const head = Buffer.from([0x80 | track, 0, 0, key ? 0x80 : 0]);
  return el('1f43b675', uint('e7', Math.max(0, tsUs / SCALE_US)), el('a3', head, Buffer.from(data)));
}

module.exports = { header, block };
