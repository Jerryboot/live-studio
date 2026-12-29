// Makes small PDF files for the checks, with turned pages and, if wanted, a password.
import crypto from 'node:crypto';
const md5 = (...b) => crypto.createHash('md5').update(Buffer.concat(b)).digest();
const rc4 = (key, data) => { const s = [...Array(256).keys()]; let j = 0; for (let i = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; } let a = 0, b = 0; return Buffer.from(data.map((x) => { a = (a + 1) & 255; b = (b + s[a]) & 255; [s[a], s[b]] = [s[b], s[a]]; return x ^ s[(s[a] + s[b]) & 255]; })); };
/** pages: [{w,h,rot,rgb,text}] */
export function makePdf(pages, password) {
  const objs = [`<</Type/Catalog/Pages 2 0 R>>`, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, k) => `${4 + k * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>'];
  let key; const id = md5(Buffer.from('id'));
  if (password) {
    const pad = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex'), up = Buffer.concat([Buffer.from(password), pad]).subarray(0, 32), O = rc4(md5(up).subarray(0, 5), up), P = Buffer.alloc(4); P.writeInt32LE(-4);
    key = md5(up, O, P, id).subarray(0, 5); var enc = `<</Filter/Standard/V 1/R 2/O<${O.toString('hex')}>/U<${rc4(key, pad).toString('hex')}>/P -4>>`;
  }
  pages.forEach((p, k) => {
    // The top left corner of the page as stored is white, so turning can be checked.
    const s = `${p.rgb.join(' ')} rg 0 0 ${p.w} ${p.h} re f 1 1 1 rg 0 ${p.h * 0.8} ${p.w * 0.2} ${p.h * 0.2} re f BT /F 60 Tf ${p.w * 0.3} ${p.h * 0.45} Td (${p.text}) Tj ET`, n = 5 + k * 2;
    let b = Buffer.from(s, 'latin1'); if (key) b = rc4(md5(key, Buffer.from([n & 255, n >> 8, 0, 0, 0])).subarray(0, 10), b);
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${p.w} ${p.h}]${p.rot ? `/Rotate ${p.rot}` : ''}/Resources<</Font<</F 3 0 R>>>>/Contents ${n} 0 R>>`, b);
  });
  if (enc) objs.push(enc);
  const out = [Buffer.from('%PDF-1.4\n')], at = []; let len = out[0].length; const add = (b) => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); out.push(b); len += b.length; };
  objs.forEach((o, k) => { at.push(len); add(`${k + 1} 0 obj\n`); if (Buffer.isBuffer(o)) { add(`<</Length ${o.length}>>stream\n`); add(o); add('\nendstream'); } else add(o); add('\nendobj\n'); });
  const x = len; add(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R${enc ? `/Encrypt ${objs.length} 0 R/ID[<${id.toString('hex')}><${id.toString('hex')}>]` : ''}>>\nstartxref\n${x}\n%%EOF`);
  return Buffer.concat(out);
}