// Lets a signing character listen to the show: taps the sound, has it turned into words on this computer, and passes each word on once.
import { Signer } from './signer.js';

const ears = new Map(); // input id -> listener
window.studio.on('heard', ({ id, line }) => ears.get(id)?.line(line));

export async function listenFor(i, eng, changed) {
  i.stopHear?.();
  const s = (i.signer ||= new Signer()), { studio } = window, ac = eng.ac; let from = null, stopped = false, done = 0, words = [], hold = 0, fails = 0, again = 0;
  const say = (t) => { if (i.status !== t) { i.status = t; changed(); } };
  const pass = (n) => { for (; done < n; done++) if (words[done]) s.hear(words[done], i.p.spell); };
  const got = i.heard = { sound: 0, word: 0, text: '', since: performance.now() }; // for the message in Settings
  const ear = {
    line(l) {
      if (stopped) return;
      if (l === 'gone') { words = []; done = 0; if (++fails > 3) return say('Listening keeps stopping. Press Reconnect in Settings.'); say('Listening stopped, starting again'); again = setTimeout(begin, 1500); return; }
      const end = l[0] === 'f'; words = l.slice(2).split(' ').filter(Boolean); clearTimeout(hold); fails = 0;
      if (words.length) { got.word = performance.now(); got.text = words.slice(-8).join(' '); }
      // The newest word may still grow (friend, friends), so it waits for the next one or a short pause.
      if (end) { pass(words.length); words = []; done = 0; } else { pass(words.length - 1); hold = setTimeout(() => pass(words.length), 700); }
    },
  };
  // Tapped after the Sound on/off switch, so a microphone that viewers cannot hear is never signed to them.
  const low = [0, 1].map(() => new BiquadFilterNode(ac, { type: 'lowpass', frequency: 7000, channelCount: 1, channelCountMode: 'explicit' }));
  const tap = new AudioWorkletNode(ac, 'ear', { channelCount: 1, channelCountMode: 'explicit' }), hush = new GainNode(ac, { gain: 0 });
  low[0].connect(low[1]).connect(tap).connect(hush).connect(eng.dest);
  const wire = () => { const want = i.p.hear ? eng.get(i.p.hear)?.node?.gain || null : eng.bus; if (i.p.hear && !want) say('The input it listens to is closed. Choose another in Settings.'); else if (/^The input it/.test(i.status)) say(''); if (want === from) return; try { from?.disconnect(low[0]); } catch { /* that input was already closed */ } from = want; from?.connect(low[0]); };
  const timer = setInterval(wire, 400); wire();
  i.stopHear = () => {
    stopped = true; clearInterval(timer); clearTimeout(hold); clearTimeout(again); ears.delete(i.id); i.stopHear = null; s.clear();
    try { from?.disconnect(low[0]); } catch { /* already closed */ } tap.port.postMessage('stop'); low[1].disconnect(); tap.disconnect(); hush.disconnect(); studio.call('hearStop', i.id);
  };
  const begin = async () => {
    try { await studio.call('hearStart', i.id); if (!stopped) { tap.port.onmessage = (e) => { if (e.data.some((v) => Math.abs(v) > 0.006)) got.sound = performance.now(); studio.hear(i.id, e.data); }; say(''); } }
    catch (e) { if (!stopped) say(String(e.message || e).replace(/^Error invoking remote method 'api': (Error: )?/, '')); }
  };
  ears.set(i.id, ear); say('Getting ready to listen'); await begin();
}

/** What a signing character is doing, in words, so it is clear why it stands still. */
export function hearing(i) {
  const s = i.signer, g = i.heard, t = performance.now(); if (i.status) return i.status; if (!s || !g) return 'Getting ready';
  const last = g.text ? ` Last heard: "${g.text}".` : '';
  if (s.word) return `Signing: ${s.word.toLowerCase()}.${last}`;
  if (t - Math.max(g.sound, g.since) > 3000) return 'No sound is reaching the character, so there is nothing to sign.' + last;
  if (g.sound && t - Math.max(g.word, g.since) > 8000) return 'The character hears sound, but cannot make out any words. Loud music can hide them.' + last;
  return 'Listening for words.' + last;
}