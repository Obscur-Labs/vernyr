import { rgb } from 'pdf-lib';
import * as PDF from './legalPdf';
import type { Run, Writer } from './legalPdf';

/** The "Audit Trail" page of a signed document: document details, then every signing event with its time, IP and device. */

export interface AuditEvent { name: string; contact: string[]; role: string; at: Date; details: [string, string][][]; box?: { title: string; rows: [string, string][] }; consent?: string }
export interface AuditTrail { documents: { name: string; id: string; hash: string; completed: Date }[]; facts: [string, string][]; events: AuditEvent[]; verifyUrl: string; brand?: string }

const BAND = rgb(0.953, 0.949, 0.996), SKY = rgb(0.937, 0.969, 1), RULE = rgb(0.86, 0.87, 0.91), INK = rgb(0.043, 0.063, 0.125), VIOLET = rgb(0.357, 0.337, 0.914);
const SIZE = 8, LH = 10.4, PAD = 5.5;
const FULL = PDF.PW - 2 * PDF.M;
// x offset and width of the columns; one document has no number column
const DOC_COLS = [[6, 144], [156, 76], [238, 168], [412, 82]] as const;
const DOCS_COLS = [[6, 24], [32, 118], [156, 76], [238, 168], [412, 82]] as const;
const EVENT_COLS = [[6, 22], [30, 122], [158, 98], [262, 232]] as const;

export const stamp = (d: Date | string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}:${p.second} IST`;
};
export function agent(ua?: string | null) {
  const s = String(ua ?? '');
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) ? 'iOS' : /Windows/.test(s) ? 'Windows' : /Mac OS/.test(s) ? 'macOS' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : 'Unknown';
  const browser = /Edg(A|iOS)?\//.test(s) ? 'Edge' : /SamsungBrowser\//.test(s) ? 'Samsung Internet' : /OPR\//.test(s) ? 'Opera' : /Firefox\/|FxiOS\//.test(s) ? 'Firefox' : /Chrome\/|CriOS\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Unknown';
  const device = /iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s)) ? 'Tablet' : /Mobile|iPhone/.test(s) ? 'Phone' : s ? 'Computer' : 'Unknown';
  return [['OS', os], ['Browser', browser], ['Device', device]] as [string, string][];
}

// a word wider than its column (a long email address) is cut into pieces that fit
function wrap(w: Writer, runs: Run[], width: number) {
  const cut = (word: string, b: boolean) => {
    const f = b ? w.bold : w.font, out: string[] = [];
    let part = '';
    for (const ch of PDF.W(word)) { if (part && f.widthOfTextAtSize(part + ch, SIZE) > width) { out.push(part); part = ''; } part += ch; }
    return [...out, part].join(' ');
  };
  return PDF.layout(w, runs.map((r) => ({ ...r, t: r.t.replace(/\S+/g, (x) => cut(x, r.b)) })), SIZE, width);
}
const text = (t: string, b = false): Run[] => [{ t, b }];
const pairs = (row: [string, string][]): Run[] => row.flatMap(([k, v], i) => [{ t: `${i ? ', ' : ''}${k}: `, b: true }, { t: v, b: false }]);
type Lines = ReturnType<typeof wrap>;

function put(w: Writer, lines: Lines, x: number, y: number) {
  lines.forEach((ln, i) => {
    let cx = x;
    ln.forEach((r, j) => {
      const f = r.b ? w.bold : w.font;
      if (j && r.gap) cx += w.font.widthOfTextAtSize(' ', SIZE);
      w.page.drawText(r.t!, { x: cx, y: y - i * LH, size: SIZE, font: f, color: INK });
      cx += f.widthOfTextAtSize(r.t!, SIZE);
    });
  });
}
const rule = (w: Writer, y: number) => w.page.drawLine({ start: { x: PDF.M, y }, end: { x: PDF.M + FULL, y }, thickness: 0.6, color: RULE });

// w.y is the top edge of the next block on this page
function band(w: Writer, title: string, keep: number) {
  w.need(24 + keep);
  w.page.drawRectangle({ x: PDF.M, y: w.y - 20, width: FULL, height: 20, color: BAND });
  w.page.drawText(title, { x: PDF.M + 7, y: w.y - 14, size: 10.5, font: w.font, color: VIOLET });
  w.y -= 20;
}
function row(w: Writer, cols: readonly (readonly [number, number])[], cells: Lines[], extra = 0) {
  const h = Math.max(...cells.map((c) => c.length)) * LH + 2 * PAD + extra;
  w.need(h);
  cells.forEach((c, i) => put(w, c, PDF.M + cols[i][0], w.y - PAD - SIZE));
  w.y -= h;
  return h;
}
const head = (w: Writer, cols: readonly (readonly [number, number])[], names: string[]) => { row(w, cols, names.map((n, i) => wrap(w, text(n, true), cols[i][1]))); rule(w, w.y); };

export function drawAuditTrail(w: Writer, a: AuditTrail) {
  w.newPage();
  w.y += 12;
  const title = 'Audit Trail';
  w.page.drawText(title, { x: (PDF.PW - w.bold.widthOfTextAtSize(title, 14)) / 2, y: w.y - 12, size: 14, font: w.bold, color: INK });
  w.y -= 26;

  band(w, 'About Audit Trail', 40);
  const about = wrap(w, text(`This page lists each recorded step of the electronic signing of this document: when it was opened, when the one-time codes were sent, and who signed, with the date and time, IP address and device. The ${a.brand ?? 'La Europa'} portal fills it in automatically at signing.`), FULL - 12);
  put(w, about, PDF.M + 6, w.y - PAD - SIZE);
  w.y -= about.length * LH + 2 * PAD + 4;

  band(w, 'Document Details', 60);
  const many = a.documents.length > 1, cols = many ? DOCS_COLS : DOC_COLS;
  head(w, cols, [...(many ? ['No.'] : []), 'Document name', 'Document ID', 'Document hash (SHA-256)', 'Completion time']);
  a.documents.forEach((d, i) => {
    row(w, cols, [...(many ? [text(`${i + 1}.`)] : []), text(d.name), text(d.id), text(d.hash.replace(/(.{32})(?=.)/g, '$1 ')), text(stamp(d.completed))].map((r, j) => wrap(w, r, cols[j][1])));
    rule(w, w.y);
  });
  const facts = a.facts.map((f) => wrap(w, pairs([f]), FULL - 12));
  w.need(facts.reduce((n, f) => n + f.length * LH, 0) + 2 * PAD);
  w.y -= PAD;
  for (const f of facts) { put(w, f, PDF.M + 6, w.y - SIZE); w.y -= f.length * LH; }
  w.y -= PAD + 4;

  band(w, 'Audit Details', 90);
  head(w, EVENT_COLS, ['No.', 'Name', 'Date', 'Details']);
  a.events.forEach((e, i) => {
    const [dx, dw] = EVENT_COLS[3];
    const who = [...wrap(w, text(e.name, true), EVENT_COLS[1][1]), ...e.contact.flatMap((c) => wrap(w, text(c), EVENT_COLS[1][1])), ...wrap(w, text(`Role: ${e.role}`), EVENT_COLS[1][1])];
    const details = e.details.flatMap((d) => wrap(w, pairs(d), dw));
    const boxed = e.box ? e.box.rows.flatMap((r) => wrap(w, pairs([r]), dw - 16)) : [];
    const boxH = e.box ? boxed.length * LH + 12 : 0;
    const detailsH = details.length * LH + (e.box ? LH + boxH + 2 : 0);
    const h = Math.max(who.length * LH, detailsH) + 2 * PAD;
    const consent = e.consent ? wrap(w, [{ t: 'Consent provided: ', b: true }, { t: e.consent, b: false }], FULL - 16) : [];
    const consentH = consent.length ? consent.length * LH + 2 * PAD + 2 : 0;
    const page = w.page;
    w.need(h + consentH);
    if (w.page !== page) head(w, EVENT_COLS, ['No.', 'Name', 'Date', 'Details']);
    const top = w.y, y = top - PAD - SIZE;
    put(w, wrap(w, text(`${i + 1}.`), 24), PDF.M + EVENT_COLS[0][0], y);
    put(w, who, PDF.M + EVENT_COLS[1][0], y);
    put(w, wrap(w, text(stamp(e.at)), EVENT_COLS[2][1]), PDF.M + EVENT_COLS[2][0], y);
    put(w, details, PDF.M + dx, y);
    if (e.box) {
      const by = y - details.length * LH;
      put(w, wrap(w, text(`${e.box.title}:`, true), dw), PDF.M + dx, by);
      const boxTop = by - 4;
      w.page.drawRectangle({ x: PDF.M + dx, y: boxTop - boxH, width: dw, height: boxH, borderColor: RULE, borderWidth: 0.9 });
      put(w, boxed, PDF.M + dx + 8, boxTop - 6 - SIZE + 1);
    }
    w.y = top - h;
    if (consentH) {
      w.page.drawRectangle({ x: PDF.M, y: w.y - consentH, width: FULL, height: consentH, color: SKY });
      put(w, consent, PDF.M + 8, w.y - PAD - SIZE - 1);
      w.y -= consentH;
    }
    rule(w, w.y);
  });
  const foot = wrap(w, [{ t: 'Check this document: ', b: true }, { t: `scan the QR code on this page or open ${a.verifyUrl}. The SHA-256 fingerprint of this whole PDF was saved in ${a.brand ?? 'La Europa'}'s sealed record when it was made; a file changed even by one character gives a different fingerprint.`, b: false }], FULL - 12);
  w.need(foot.length * LH + 2 * PAD);
  put(w, foot, PDF.M + 6, w.y - PAD - SIZE);
  w.y -= foot.length * LH + 2 * PAD;
}
