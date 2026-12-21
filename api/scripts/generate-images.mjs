#!/usr/bin/env node
// Draws the demo product images: two flat SVG illustrations per product in src/seed/data.ts,
// written to api/public/images/<key>.svg (main view) and <key>-2.svg (alternate view).
// No dependencies, safe to re-run. From the repo root: node api/scripts/generate-images.mjs
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = join(API_DIR, 'src', 'seed', 'data.ts');
const OUT_DIR = join(API_DIR, 'public', 'images');

// ------------------------------------------------------------------ primitives
const f = (v) => Math.round(v * 10) / 10;
function el(tag, attrs) {
  let s = `<${tag}`;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    s += ` ${k}="${typeof v === 'number' ? f(v) : v}"`;
  }
  return s + '/>';
}
const rect = (x, y, width, height, rx, fill, more = {}) =>
  el('rect', { x, y, width, height, rx: rx || undefined, fill, ...more });
const circle = (cx, cy, r, fill, more = {}) => el('circle', { cx, cy, r, fill, ...more });
const ellipse = (cx, cy, rx, ry, fill, more = {}) => el('ellipse', { cx, cy, rx, ry, fill, ...more });
const path = (d, fill, more = {}) => el('path', { d, fill, ...more });
const polygon = (points, fill, more = {}) => el('polygon', { points, fill, ...more });
const line = (x1, y1, x2, y2, stroke, w, more = {}) =>
  el('line', { x1, y1, x2, y2, stroke, 'stroke-width': w, 'stroke-linecap': 'round', ...more });
const ring = (cx, cy, r, stroke, w, more = {}) => circle(cx, cy, r, 'none', { stroke, 'stroke-width': w, ...more });
const curve = (d, stroke, w, more = {}) =>
  path(d, 'none', { stroke, 'stroke-width': w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...more });
const group = (transform, ...parts) => `<g transform="${transform}">${parts.join('')}</g>`;
const shadow = (cx, cy, rx, ry = 14) => ellipse(cx, cy, rx, ry, '#0f172a', { opacity: 0.1 });
const clipCircle = (id, cx, cy, r) => `<defs><clipPath id="${id}">${circle(cx, cy, r, '#000')}</clipPath></defs>`;
const clipped = (id, ...parts) => `<g clip-path="url(#${id})">${parts.join('')}</g>`;

function polyPoints(cx, cy, r, sides, rotDeg) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = ((rotDeg + (i * 360) / sides) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}
const ptsAttr = (pts) => pts.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');

/** Lighten (amt > 0) or darken (amt < 0) a #rrggbb colour. */
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const target = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  return (
    '#' +
    [(n >> 16) & 255, (n >> 8) & 255, n & 255]
      .map((v) => Math.round((target - v) * p + v).toString(16).padStart(2, '0'))
      .join('')
  );
}

// ------------------------------------------------------------------ motifs
// Each motif draws one object centred on (400, 300) in the 800x600 canvas, with its own
// floor shadow. c = { a, b, c, d } colours (a = main), o = per-product options.
const MOTIFS = {
  headphones: (c) => [
    shadow(400, 490, 175),
    curve('M262 330 A138 138 0 0 1 538 330', c.a, 26),
    curve('M299.5 272 A116 116 0 0 1 500.5 272', c.b, 12),
    rect(248, 316, 28, 46, 8, c.b),
    rect(524, 316, 28, 46, 8, c.b),
    rect(284, 352, 32, 108, 15, c.b),
    rect(484, 352, 32, 108, 15, c.b),
    rect(210, 338, 86, 134, 40, c.a),
    rect(504, 338, 86, 134, 40, c.a),
    ring(253, 405, 22, c.c, 5),
    ring(547, 405, 22, c.c, 5),
    rect(224, 356, 14, 70, 7, '#ffffff', { opacity: 0.14 }),
  ],

  camera: (c) => [
    shadow(400, 470, 205),
    rect(256, 208, 52, 34, 6, c.b),
    rect(476, 204, 58, 38, 7, c.b),
    path('M330 250 L360 176 L440 176 L470 250 Z', c.a),
    path('M350 250 L372 192 L428 192 L450 250 Z', shade(c.a, -0.12)),
    rect(220, 236, 360, 200, 26, c.b),
    rect(220, 236, 360, 64, 26, c.a),
    rect(220, 272, 360, 28, 0, c.a),
    rect(500, 252, 42, 22, 5, shade(c.a, -0.25)),
    circle(262, 268, 9, shade(c.a, -0.3)),
    circle(400, 352, 98, shade(c.b, 0.2)),
    circle(400, 352, 82, c.b),
    ring(400, 352, 82, c.a, 7),
    circle(400, 352, 60, '#0b1220'),
    circle(400, 352, 42, c.c, { opacity: 0.55 }),
    circle(400, 352, 22, '#0b1220'),
    circle(380, 332, 10, '#ffffff', { opacity: 0.75 }),
  ],

  keyboard: (c) => {
    const out = [
      shadow(400, 466, 245),
      curve('M400 230 C400 190 452 182 462 140', c.d, 8),
      rect(160, 240, 480, 214, 24, shade(c.a, -0.2)),
      rect(160, 226, 480, 214, 24, c.a),
    ];
    const rows = [
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5],
      [1.75, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.25],
      [2.25, 1, 1, 1, 1, 1, 1, 1, 1, 2.75],
      [1.5, 1.5, 7, 1.5, 1.5],
    ];
    rows.forEach((row, r) => {
      let x = 182;
      row.forEach((u, i) => {
        const w = u * 34 - 6;
        const fill = r === 0 && i === 0 ? c.c : u !== 1 && u !== 7 ? c.d : c.b;
        out.push(rect(x, 248 + r * 34, w, 28, 6, fill));
        x += u * 34;
      });
    });
    return out;
  },

  watch: (c, o) => {
    const out = [shadow(400, 500, 115, 12), rect(352, 104, 96, 392, 38, c.b)];
    if (o.smart) {
      out.push(
        rect(498, 262, 16, 46, 6, shade(c.a, -0.25)),
        rect(296, 186, 208, 228, 56, c.a),
        rect(314, 204, 172, 192, 42, '#0b1020'),
        ring(400, 300, 56, c.c, 13, { opacity: 0.22 }),
        ring(400, 300, 56, c.c, 13, { 'stroke-dasharray': '250 400', 'stroke-linecap': 'round', transform: 'rotate(-90 400 300)' }),
        ring(400, 300, 35, '#a3e635', 11, { opacity: 0.22 }),
        ring(400, 300, 35, '#a3e635', 11, { 'stroke-dasharray': '150 300', 'stroke-linecap': 'round', transform: 'rotate(-90 400 300)' }),
        circle(400, 300, 9, '#f472b6'),
      );
    } else {
      out.push(
        rect(344, 420, 112, 16, 6, shade(c.b, -0.2)),
        circle(400, 456, 5, shade(c.b, -0.4)),
        circle(400, 476, 5, shade(c.b, -0.4)),
        rect(510, 286, 24, 28, 6, shade(c.a, -0.15)),
        rect(352, 156, 96, 44, 12, shade(c.a, -0.1)),
        rect(352, 400, 96, 44, 12, shade(c.a, -0.1)),
        circle(400, 300, 126, c.a),
        ring(400, 300, 120, shade(c.a, -0.18), 6),
        circle(400, 300, 104, c.c),
        ellipse(370, 260, 70, 40, '#ffffff', { opacity: 0.08, transform: 'rotate(-35 370 260)' }),
      );
      for (let i = 0; i < 12; i++) {
        const big = i % 3 === 0;
        out.push(rect(396, 204, 8, big ? 26 : 14, 2, '#f8fafc', { transform: `rotate(${i * 30} 400 300)` }));
      }
      out.push(
        line(400, 300, 400, 244, '#f8fafc', 9, { transform: 'rotate(-58 400 300)' }),
        line(400, 300, 400, 218, '#f8fafc', 6, { transform: 'rotate(62 400 300)' }),
        line(400, 322, 400, 212, '#f59e0b', 2.5, { transform: 'rotate(160 400 300)' }),
        circle(400, 300, 8, '#f8fafc'),
      );
    }
    return out;
  },

  espresso: (c) => [
    shadow(400, 480, 180),
    rect(264, 152, 272, 26, 10, shade(c.a, -0.22)),
    curve('M528 256 L552 256 L552 396', '#94a3b8', 9),
    rect(272, 170, 256, 304, 28, c.a),
    rect(290, 192, 16, 250, 8, '#ffffff', { opacity: 0.25 }),
    circle(400, 220, 27, '#f8fafc'),
    ring(400, 220, 27, c.b, 5),
    line(400, 220, 414, 206, '#ef4444', 3),
    rect(334, 260, 132, 30, 10, c.b),
    rect(232, 294, 124, 15, 7, '#111827'),
    rect(350, 288, 100, 24, 8, shade(c.b, 0.15)),
    line(388, 314, 388, 370, c.c, 4),
    line(412, 314, 412, 370, c.c, 4),
    ring(446, 398, 15, '#f8fafc', 8),
    rect(364, 366, 72, 64, 15, '#f8fafc'),
    ellipse(400, 370, 32, 6, c.c),
    rect(292, 430, 216, 24, 8, c.b),
  ],

  laptop: (c) => [
    shadow(400, 450, 255, 12),
    rect(228, 138, 344, 240, 18, c.a),
    rect(246, 156, 308, 204, 8, '#0f172a'),
    rect(264, 176, 116, 12, 6, c.c),
    rect(264, 200, 200, 9, 4.5, '#334155'),
    rect(264, 218, 160, 9, 4.5, '#334155'),
    rect(264, 246, 130, 92, 10, shade(c.c, -0.35)),
    rect(406, 246, 130, 92, 10, '#1e293b'),
    circle(329, 292, 24, c.c, { opacity: 0.8 }),
    rect(424, 268, 94, 10, 5, '#475569'),
    rect(424, 290, 70, 10, 5, '#475569'),
    path('M196 378 L604 378 L640 420 Q644 432 630 432 L170 432 Q156 432 160 420 Z', shade(c.a, 0.15)),
    rect(196, 378, 408, 7, 0, shade(c.a, -0.2)),
    rect(350, 420, 100, 6, 3, shade(c.a, -0.15)),
  ],

  sofa: (c, o) => {
    const t = o.tufted;
    const out = [
      shadow(400, 478, 250),
      rect(212, 424, 20, 44, t ? 9 : 4, c.b),
      rect(568, 424, 20, 44, t ? 9 : 4, c.b),
      rect(196, 176, 408, 190, t ? 50 : 30, c.a),
      rect(176, 350, 448, 84, 22, shade(c.a, -0.15)),
      rect(246, 316, 152, 64, 16, shade(c.a, 0.1)),
      rect(402, 316, 152, 64, 16, shade(c.a, 0.1)),
      rect(150, t ? 240 : 250, 104, t ? 192 : 182, t ? 52 : 24, shade(c.a, -0.06)),
      rect(546, t ? 240 : 250, 104, t ? 192 : 182, t ? 52 : 24, shade(c.a, -0.06)),
    ];
    if (t) {
      out.push(ellipse(202, 246, 56, 24, shade(c.a, 0.06)), ellipse(598, 246, 56, 24, shade(c.a, 0.06)));
      for (let r = 0; r < 3; r++) {
        for (let x = 262 + (r % 2) * 26; x <= 540; x += 52) out.push(circle(x, 206 + r * 34, 4, shade(c.a, -0.35)));
      }
      out.push(rect(176, 350, 448, 6, 3, shade(c.a, -0.3)));
    } else {
      out.push(rect(222, 196, 172, 120, 20, shade(c.a, 0.06)), rect(406, 196, 172, 120, 20, shade(c.a, 0.06)));
    }
    return out;
  },

  loungechair: (c) => [
    shadow(400, 478, 175),
    line(400, 424, 296, 468, c.c, 12),
    line(400, 424, 504, 468, c.c, 12),
    line(400, 424, 416, 476, c.c, 12),
    rect(390, 378, 20, 52, 6, c.c),
    group(
      'rotate(-14 306 252)',
      rect(232, 118, 148, 264, 60, c.b),
      rect(248, 134, 116, 232, 48, c.a),
      circle(306, 200, 4, shade(c.a, -0.35)),
      circle(306, 260, 4, shade(c.a, -0.35)),
      circle(306, 320, 4, shade(c.a, -0.35)),
    ),
    rect(262, 330, 300, 64, 30, c.b),
    rect(276, 310, 272, 52, 24, c.a),
    line(498, 300, 488, 334, c.b, 12),
    rect(300, 282, 214, 20, 10, c.b),
    rect(296, 316, 220, 6, 3, shade(c.a, 0.18)),
  ],

  table: (c) => {
    const out = [
      shadow(400, 472, 250),
      rect(252, 280, 18, 162, 5, shade(c.a, -0.3)),
      rect(530, 280, 18, 162, 5, shade(c.a, -0.3)),
      path('M222 226 L578 226 L630 268 L170 268 Z', c.a),
    ];
    for (let i = 0; i < 3; i++) out.push(curve(`M${240 - i * 14} ${236 + i * 11} L${560 + i * 14} ${236 + i * 11}`, shade(c.a, -0.12), 2));
    out.push(
      rect(170, 268, 460, 20, 4, shade(c.a, -0.15)),
      rect(194, 288, 412, 20, 0, shade(c.a, -0.28)),
      rect(186, 286, 24, 184, 5, shade(c.a, -0.08)),
      rect(590, 286, 24, 184, 5, shade(c.a, -0.08)),
      circle(386, 208, 14, '#f97316'),
      circle(414, 206, 14, '#eab308'),
      circle(400, 196, 14, '#ef4444'),
      path('M352 208 L448 208 Q440 238 400 240 Q360 238 352 208 Z', c.c),
    );
    return out;
  },

  desk: (c) => {
    const out = [
      shadow(400, 474, 235),
      rect(540, 254, 18, 196, 5, shade(c.a, -0.32)),
      rect(176, 226, 448, 30, 8, c.a),
      rect(176, 226, 448, 9, 4, shade(c.a, 0.15)),
      rect(196, 256, 180, 210, 6, shade(c.a, -0.12)),
      rect(376, 256, 204, 32, 0, shade(c.a, -0.2)),
      rect(382, 260, 192, 24, 4, shade(c.a, -0.02)),
      rect(463, 267, 30, 9, 4.5, c.c),
      rect(578, 256, 24, 210, 6, shade(c.a, -0.15)),
      rect(470, 204, 92, 13, 3, '#1e3a8a'),
      rect(478, 191, 76, 13, 3, '#b45309'),
      rect(236, 196, 28, 30, 7, '#f8fafc'),
      ring(268, 210, 8, '#f8fafc', 4),
    ];
    for (let i = 0; i < 3; i++) {
      out.push(rect(210, 270 + i * 64, 152, 54, 6, shade(c.a, 0.06)), rect(266, 292 + i * 64, 40, 10, 5, c.c));
    }
    return out;
  },

  lamp: (c) =>
    group(
      'translate(-40 0)',
      path('M460 309 L564 249 L720 462 L478 462 Z', c.c, { opacity: 0.35 }),
      ellipse(600, 462, 125, 11, c.c, { opacity: 0.55 }),
      shadow(335, 472, 110, 10),
      rect(250, 434, 170, 28, 14, c.a),
      line(335, 432, 292, 292, c.a, 14),
      line(292, 292, 470, 206, c.a, 14),
      line(318, 302, 456, 236, c.b, 4, { 'stroke-dasharray': '4 6' }),
      circle(292, 292, 15, c.b),
      circle(292, 292, 6, c.a),
      group(
        'translate(470 206) rotate(-30)',
        rect(-10, -10, 20, 18, 4, c.b),
        path('M-22 4 L22 4 L62 84 Q0 98 -62 84 Z', c.a),
        ellipse(0, 86, 48, 9, c.c),
      ),
      circle(470, 206, 12, c.b),
    ),

  coat: (c) => [
    shadow(400, 484, 165),
    curve('M300 166 L400 128 L500 166', '#a8a29e', 6),
    curve('M400 128 L400 116 Q400 100 416 102 Q430 106 426 120', '#94a3b8', 6),
    path(
      'M344 150 L456 150 L548 196 Q566 204 568 224 L590 424 L542 432 L522 290 L526 472 L274 472 L278 290 L258 432 L210 424 L232 224 Q234 204 252 196 Z',
      c.a,
    ),
    curve('M522 290 L512 226', shade(c.a, -0.22), 3),
    curve('M278 290 L288 226', shade(c.a, -0.22), 3),
    line(546, 404, 588, 398, shade(c.a, -0.25), 5),
    line(212, 398, 254, 404, shade(c.a, -0.25), 5),
    path('M360 150 L400 236 L440 150 Z', c.c),
    path('M344 150 Q400 136 456 150 L440 160 Q400 150 360 160 Z', shade(c.a, -0.28)),
    path('M344 150 L362 152 L400 240 L400 272 L326 196 L340 182 Z', shade(c.a, -0.15)),
    path('M456 150 L438 152 L400 240 L400 272 L474 196 L460 182 Z', shade(c.a, -0.15)),
    line(400, 272, 400, 470, shade(c.a, -0.22), 2),
    circle(378, 304, 7, c.b),
    circle(422, 304, 7, c.b),
    circle(378, 354, 7, c.b),
    circle(422, 354, 7, c.b),
    rect(298, 384, 70, 12, 3, shade(c.a, -0.2)),
    rect(432, 384, 70, 12, 3, shade(c.a, -0.2)),
    rect(436, 236, 46, 8, 3, shade(c.a, -0.2)),
  ],

  sneaker: (c) => {
    const out = [
      shadow(414, 462, 245),
      rect(180, 432, 472, 22, 11, shade(c.a, -0.35)),
      path('M196 404 L194 300 Q194 268 226 262 L296 250 Q322 246 338 264 L392 318 Q430 336 528 348 Q612 360 630 404 Z', c.a),
      path('M196 404 L194 300 Q194 268 226 262 L250 259 L266 404 Z', shade(c.a, -0.16)),
      rect(186, 246, 22, 42, 8, shade(c.a, -0.32)),
      path('M540 350 Q612 360 630 404 L522 404 Q516 370 540 350 Z', shade(c.a, 0.2)),
      path('M300 252 L322 214 Q336 204 350 214 L372 292 Z', shade(c.a, -0.08)),
      path('M296 250 Q322 246 338 264 L410 330 L394 344 L326 280 Q312 266 296 270 Z', shade(c.a, -0.22)),
    ];
    for (let i = 0; i < 5; i++) {
      const x = 330 + i * 16;
      const y = 270 + i * 15;
      out.push(line(x - 10, y + 12, x + 14, y - 10, c.c, 5));
    }
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < 6; i++) out.push(circle(430 + i * 15 + r * 7, 372 + r * 13, 2.5, shade(c.a, 0.3)));
    }
    out.push(path('M180 404 L640 404 Q652 404 652 416 L652 422 Q652 440 630 440 L204 440 Q178 440 176 420 Q176 404 180 404 Z', c.b));
    out.push(curve('M200 424 L630 424', shade(c.b, -0.12), 3));
    return out;
  },

  bag: (c) => [
    shadow(400, 472, 195),
    curve('M246 236 C250 56 550 56 554 236', shade(c.a, -0.25), 18),
    rect(214, 222, 372, 236, 26, c.a),
    path('M214 248 Q214 222 240 222 L560 222 Q586 222 586 248 L586 352 Q586 378 560 378 L240 378 Q214 378 214 352 Z', shade(c.a, -0.1)),
    rect(230, 236, 340, 128, 16, 'none', { stroke: shade(c.a, 0.35), 'stroke-width': 2.5, 'stroke-dasharray': '7 6' }),
    rect(306, 300, 34, 124, 6, shade(c.a, -0.3)),
    rect(460, 300, 34, 124, 6, shade(c.a, -0.3)),
    rect(298, 350, 50, 30, 6, 'none', { stroke: c.c, 'stroke-width': 5 }),
    rect(452, 350, 50, 30, 6, 'none', { stroke: c.c, 'stroke-width': 5 }),
    line(323, 352, 323, 378, c.c, 3),
    line(477, 352, 477, 378, c.c, 3),
    rect(226, 226, 22, 34, 6, shade(c.a, -0.25)),
    rect(552, 226, 22, 34, 6, shade(c.a, -0.25)),
  ],

  saree: (c) => {
    const out = [shadow(400, 470, 220)];
    const folds = [
      [196, 372, 408, shade(c.a, -0.18)],
      [216, 300, 368, shade(c.a, -0.09)],
      [236, 228, 328, c.a],
    ];
    for (const [x, y, w, fill] of folds) {
      out.push(rect(x, y, w, 80, 10, fill));
      out.push(rect(x, y + 56, w, 18, 0, c.c));
      for (let bx = x + 14; bx < x + w - 6; bx += 22) out.push(circle(bx, y + 65, 3.5, fill));
      for (let bx = x + 30; bx < x + w - 20; bx += 44) out.push(circle(bx, y + 28, 4, c.c, { opacity: 0.85 }));
    }
    out.push(path('M560 236 Q600 300 584 380 Q574 430 600 452 L612 446 Q590 420 598 380 Q614 300 574 228 Z', c.c, { opacity: 0.9 }));
    return out;
  },

  sunglasses: (c) => {
    const lens = 'M252 248 L356 248 Q374 248 372 270 Q366 352 304 352 Q236 352 236 280 Q236 248 252 248 Z';
    const side = [
      path(lens, c.a, { opacity: 0.88, stroke: c.b, 'stroke-width': 7 }),
      curve('M254 270 Q262 260 292 260', '#ffffff', 6, { opacity: 0.45 }),
      ellipse(380, 298, 7, 12, '#f8fafc', { opacity: 0.8 }),
      line(236, 258, 202, 250, c.b, 7),
    ].join('');
    return [
      shadow(400, 420, 190, 12),
      side,
      group('translate(800 0) scale(-1 1)', side),
      curve('M244 250 Q400 230 556 250', c.b, 7),
      curve('M372 270 Q400 254 428 270', c.b, 6),
    ];
  },

  book: (c, o) => {
    const [x, y, w, h] = o.wide ? [236, 186, 328, 248] : [300, 140, 200, 300];
    const cx = x + w / 2;
    const cy = y + h * (o.wide ? 0.4 : 0.38);
    const out = [
      shadow(cx - 8, y + h + 22, w * 0.6 + 30),
      rect(x + 10, y + 8, w, h, 6, '#f5ecd7'),
      line(x + w + 4, y + 22, x + w + 4, y + h - 4, '#e0d3b3', 2),
      path(`M${x} ${y + 4} L${x - 24} ${y + 16} L${x - 24} ${y + h + 8} L${x} ${y + h - 4} Z`, shade(c.a, -0.32)),
      rect(x, y, w, h, 8, c.a),
      rect(x + 16, y + 16, w - 32, h - 32, 4, 'none', { stroke: c.c, 'stroke-width': 3 }),
    ];
    if (o.emblem === 'magnifier') {
      out.push(ring(cx - 10, cy - 10, 34, c.c, 7), line(cx + 14, cy + 14, cx + 48, cy + 48, c.c, 10));
    } else if (o.emblem === 'globe') {
      out.push(
        ring(cx, cy, 50, c.c, 4),
        ellipse(cx, cy, 22, 50, 'none', { stroke: c.c, 'stroke-width': 3 }),
        line(cx - 50, cy, cx + 50, cy, c.c, 3),
        curve(`M${cx - 43} ${cy - 25} Q${cx} ${cy - 15} ${cx + 43} ${cy - 25}`, c.c, 3),
        curve(`M${cx - 43} ${cy + 25} Q${cx} ${cy + 35} ${cx + 43} ${cy + 25}`, c.c, 3),
      );
    } else if (o.emblem === 'brackets') {
      out.push(
        curve(`M${cx - 22} ${cy - 30} L${cx - 48} ${cy} L${cx - 22} ${cy + 30}`, c.c, 8),
        curve(`M${cx + 22} ${cy - 30} L${cx + 48} ${cy} L${cx + 22} ${cy + 30}`, c.c, 8),
        line(cx + 8, cy - 34, cx - 8, cy + 34, c.c, 7),
      );
    }
    const ty = y + h * 0.72;
    out.push(rect(cx - 60, ty, 120, 10, 5, c.c), rect(cx - 40, ty + 20, 80, 8, 4, c.c, { opacity: 0.7 }));
    return out;
  },

  bookset: (c, o) => {
    const out = [shadow(400, 474, 195), rect(232, 156, 336, 300, 14, c.b)];
    o.spines.forEach((col, i) => {
      const x = 254 + i * 100;
      out.push(
        rect(x, 176, 92, 262, 6, col),
        rect(x, 196, 92, 6, 0, c.c),
        rect(x, 412, 92, 6, 0, c.c),
        circle(x + 46, 258, 18, c.c),
        ellipse(x + 46, 258, 32, 8, 'none', { stroke: '#f8fafc', 'stroke-width': 3, transform: `rotate(-20 ${x + 46} 258)` }),
        circle(x + 20, 226, 2.5, '#f8fafc'),
        circle(x + 72, 296, 2, '#f8fafc'),
        rect(x + 40, 306, 12, 86, 6, '#f8fafc', { opacity: 0.8 }),
      );
    });
    out.push(rect(232, 156, 336, 20, 10, shade(c.b, 0.12)), rect(232, 438, 336, 18, 9, shade(c.b, 0.12)));
    return out;
  },

  bookstack: (c, o) => {
    const out = [shadow(400, 470, 205)];
    const books = [
      [212, 376],
      [236, 330],
      [204, 388],
      [246, 306],
    ];
    books.forEach(([x, w], i) => {
      const y = 404 - i * 54;
      const col = o.cols[i];
      const book = [
        rect(x, y, w, 48, 6, col),
        rect(x + 18, y, 10, 48, 0, shade(col, 0.3)),
        rect(x + w - 28, y, 10, 48, 0, shade(col, 0.3)),
        rect(x + w / 2 - 50, y + 19, 100, 10, 5, '#fef3c7', { opacity: 0.85 }),
      ].join('');
      out.push(i === 3 ? group(`rotate(-4 ${x + w / 2} ${y + 24})`, book) : book);
    });
    return out;
  },

  openbook: (c, o) => {
    const out = [
      shadow(380, 456, 220),
      path('M150 252 Q262 226 376 252 L384 252 Q498 226 610 252 L610 444 Q498 420 384 446 L376 446 Q262 420 150 444 Z', c.a),
      path('M162 244 Q270 216 378 244 L378 432 Q270 406 162 430 Z', c.b),
      path('M382 244 Q490 216 598 244 L598 430 Q490 406 382 432 Z', c.b),
      line(380, 244, 380, 434, shade(c.b, -0.18), 2),
    ];
    for (let i = 0; i < 7; i++) out.push(curve(`M184 ${280 + i * 20} Q270 ${262 + i * 20} 356 ${280 + i * 20}`, '#d6c7a1', 4));
    out.push(
      ellipse(490, 300, 34, 50, c.c, { transform: 'rotate(20 490 300)' }),
      curve('M478 258 Q500 300 482 342', shade(c.b, -0.05), 5),
      curve('M424 382 Q490 368 556 382', '#d6c7a1', 4),
      curve('M436 402 Q490 390 544 402', '#d6c7a1', 4),
    );
    if (o.cup) {
      out.push(
        curve('M600 352 Q588 332 602 316 Q616 300 604 282', '#a8a29e', 4, { opacity: 0.7 }),
        curve('M628 352 Q616 332 630 316 Q644 300 632 282', '#a8a29e', 4, { opacity: 0.7 }),
        ellipse(616, 456, 72, 14, '#f8fafc', { stroke: '#e7e5e4', 'stroke-width': 2 }),
        ring(670, 404, 16, '#f8fafc', 8),
        path('M564 376 L668 376 Q664 446 616 448 Q568 446 564 376 Z', '#f8fafc', { stroke: '#e7e5e4', 'stroke-width': 2 }),
        ellipse(616, 378, 50, 9, c.c),
      );
    }
    return out;
  },

  bat: (c) => {
    const parts = [rect(388, 96, 24, 134, 12, c.b)];
    for (let i = 0; i < 6; i++) parts.push(line(391, 112 + i * 18, 409, 112 + i * 18, shade(c.b, 0.3), 3));
    parts.push(
      path('M392 222 L408 222 L416 252 L384 252 Z', c.a),
      rect(362, 236, 76, 236, 18, c.a),
      rect(362, 236, 14, 236, 7, shade(c.a, -0.12)),
      rect(362, 300, 76, 26, 0, c.c),
      rect(362, 454, 76, 18, 9, shade(c.a, -0.4)),
    );
    return [
      shadow(400, 476, 170),
      group('rotate(32 400 290)', ...parts),
      circle(570, 432, 30, '#b91c1c'),
      curve('M552 408 Q566 432 552 456', '#fef2f2', 2.5),
      curve('M560 404 Q574 432 560 460', '#fef2f2', 2.5),
    ];
  },

  bicycle: (c) => {
    const out = [shadow(410, 488, 255, 10)];
    for (const cx of [250, 560]) {
      out.push(ring(cx, 380, 92, '#1f2937', 15), ring(cx, 380, 99, '#1f2937', 6, { 'stroke-dasharray': '4 6' }), ring(cx, 380, 80, '#94a3b8', 3));
      for (let a = 0; a < 180; a += 30) {
        const r = (a * Math.PI) / 180;
        out.push(line(cx + 78 * Math.cos(r), 380 + 78 * Math.sin(r), cx - 78 * Math.cos(r), 380 - 78 * Math.sin(r), '#94a3b8', 1.5));
      }
      out.push(ring(cx, 380, 20, '#cbd5e1', 4), circle(cx, 380, 8, '#475569'));
    }
    out.push(
      line(390, 392, 250, 380, c.a, 9),
      line(356, 258, 250, 380, c.a, 8),
      line(390, 392, 352, 232, c.a, 13),
      line(356, 252, 522, 246, c.a, 12),
      line(390, 392, 526, 272, c.a, 14),
      line(530, 284, 560, 380, c.b, 9),
      line(530, 284, 544, 326, '#334155', 15),
      line(520, 236, 530, 284, c.a, 15),
      line(514, 214, 520, 236, c.b, 8),
      line(494, 212, 548, 206, c.b, 8),
      path('M320 226 Q352 216 392 224 Q396 232 384 234 L330 234 Q318 232 320 226 Z', c.b),
      ring(390, 392, 26, '#475569', 4, { 'stroke-dasharray': '3 3' }),
      circle(390, 392, 16, '#475569'),
      line(390, 392, 412, 424, '#334155', 6),
      rect(400, 422, 26, 8, 3, c.b),
    );
    return out;
  },

  football: (c) => {
    const inner = [polygon(ptsAttr(polyPoints(400, 300, 44, 5, -90)), c.b)];
    const outer = [];
    for (let k = 0; k < 5; k++) {
      const deg = -90 + k * 72;
      const a = (deg * Math.PI) / 180;
      const pts = polyPoints(400 + 128 * Math.cos(a), 300 + 128 * Math.sin(a), 42, 5, deg + 180);
      outer.push(pts);
      inner.push(polygon(ptsAttr(pts), c.b));
      inner.push(line(400 + 44 * Math.cos(a), 300 + 44 * Math.sin(a), 400 + 86 * Math.cos(a), 300 + 86 * Math.sin(a), c.b, 3));
    }
    for (let k = 0; k < 5; k++) {
      const A = outer[k];
      const B = outer[(k + 1) % 5];
      let best = null;
      for (let i = 1; i < 5; i++) {
        for (let j = 1; j < 5; j++) {
          const d = Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]);
          if (!best || d < best.d) best = { d, p: A[i], q: B[j] };
        }
      }
      inner.push(line(best.p[0], best.p[1], best.q[0], best.q[1], c.b, 3));
      const mid = [(best.p[0] + best.q[0]) / 2, (best.p[1] + best.q[1]) / 2];
      const len = Math.hypot(mid[0] - 400, mid[1] - 300);
      inner.push(line(mid[0], mid[1], 400 + ((mid[0] - 400) * 160) / len, 300 + ((mid[1] - 300) * 160) / len, c.b, 3));
    }
    return [
      shadow(400, 468, 130),
      clipCircle('ball', 400, 300, 138),
      circle(400, 300, 140, c.a, { stroke: '#cbd5e1', 'stroke-width': 3 }),
      clipped('ball', ...inner),
      ellipse(350, 236, 52, 30, '#ffffff', { opacity: 0.4, transform: 'rotate(-30 350 236)' }),
    ];
  },

  cricketball: (c, o) => {
    const [cy, r] = o.signed ? [318, 112] : [300, 128];
    const out = [];
    if (o.signed) {
      out.push(
        shadow(400, 486, 175, 12),
        rect(262, 178, 276, 276, 16, '#e0e7ff', { 'fill-opacity': 0.35, stroke: '#94a3b8', 'stroke-opacity': 0.7, 'stroke-width': 3 }),
        curve('M282 200 L282 300', '#ffffff', 6, { opacity: 0.8 }),
      );
    } else {
      out.push(shadow(400, 466, 125));
    }
    out.push(
      clipCircle('ball', 400, cy, r - 1),
      circle(400, cy, r, shade(c.a, -0.25)),
      circle(392, cy - 8, r - 6, c.a),
      clipped(
        'ball',
        curve(`M372 ${cy - r} Q420 ${cy} 372 ${cy + r}`, c.b, 3.5),
        curve(`M394 ${cy - r} Q442 ${cy} 394 ${cy + r}`, c.b, 3.5),
        curve(`M383 ${cy - r} Q431 ${cy} 383 ${cy + r}`, c.b, 9, { 'stroke-dasharray': '2 8', 'stroke-linecap': 'butt' }),
      ),
      ellipse(350, cy - 52, 36, 20, '#ffffff', { opacity: 0.25, transform: `rotate(-35 350 ${cy - 52})` }),
    );
    if (o.signed) {
      out.push(
        curve(`M306 ${cy - 30} q12 -20 22 0 t22 0 t20 -6 l14 10`, c.c, 3),
        curve(`M304 ${cy + 26} c10 -16 20 16 30 0 s20 -14 34 4`, c.c, 3),
        curve(`M440 ${cy - 56} q10 -18 20 0 t18 0 l10 -8`, c.c, 3),
        curve(`M446 ${cy + 8} c8 -12 18 12 26 0 s16 -10 26 2`, c.c, 3),
        curve(`M420 ${cy + 64} q8 -14 16 0 t16 0 t14 -4`, c.c, 3),
        rect(246, 450, 308, 32, 8, '#1f2937'),
        rect(360, 459, 80, 14, 3, '#d4a017'),
      );
    }
    return out;
  },

  dumbbell: (c) => {
    const parts = [rect(286, 290, 228, 22, 10, c.c), rect(340, 287, 120, 28, 10, shade(c.c, -0.2))];
    const plates = [
      [196, 214, 174],
      [226, 226, 150],
      [256, 240, 122],
    ];
    plates.forEach(([x, y, h], i) => {
      const col = shade(c.a, i * 0.1);
      parts.push(rect(x, y, 30, h, 10, col), rect(800 - x - 30, y, 30, h, 10, col));
    });
    parts.push(
      rect(282, 262, 16, 78, 6, c.b),
      rect(502, 262, 16, 78, 6, c.b),
      rect(180, 270, 18, 62, 6, c.b),
      rect(602, 270, 18, 62, 6, c.b),
    );
    return [shadow(400, 452, 225), group('rotate(-8 400 300)', ...parts)];
  },

  yogamat: (c) => {
    const out = [
      shadow(420, 452, 250),
      path('M300 410 L640 410 L690 450 L330 450 Z', shade(c.a, 0.15)),
      line(360, 430, 660, 430, shade(c.a, -0.1), 2),
      ellipse(580, 330, 36, 80, c.a),
      rect(250, 250, 330, 160, 0, c.a),
      rect(262, 268, 312, 16, 8, '#ffffff', { opacity: 0.16 }),
      ellipse(250, 330, 40, 80, shade(c.a, -0.22)),
    ];
    for (const [rx, ry] of [[30, 62], [20, 42], [10, 22]]) out.push(ellipse(250, 330, rx, ry, 'none', { stroke: shade(c.a, 0.18), 'stroke-width': 3 }));
    out.push(
      curve('M342 248 Q420 176 482 248', c.b, 10),
      rect(330, 244, 24, 172, 6, c.b),
      rect(470, 244, 24, 172, 6, c.b),
    );
    return out;
  },

  racket: (c) => {
    const strings = [];
    for (let x = 326; x <= 474; x += 16) strings.push(line(x, 90, x, 340, '#a8a29e', 2));
    for (let y = 106; y <= 326; y += 16) strings.push(line(306, y, 494, y, '#a8a29e', 2));
    const parts = [
      `<defs><clipPath id="rk">${ellipse(400, 214, 84, 114, '#000')}</clipPath></defs>`,
      clipped('rk', ...strings),
      ellipse(400, 214, 92, 122, 'none', { stroke: c.a, 'stroke-width': 20 }),
      ellipse(400, 214, 92, 122, 'none', { stroke: shade(c.a, 0.3), 'stroke-width': 4 }),
      path('M372 330 Q400 346 428 330 L414 404 L386 404 Z', c.a),
      curve('M350 318 Q384 360 390 404', c.a, 14),
      curve('M450 318 Q416 360 410 404', c.a, 14),
      rect(384, 400, 32, 118, 10, c.b),
    ];
    for (let i = 0; i < 8; i++) parts.push(line(387, 414 + i * 13, 413, 406 + i * 13, shade(c.b, -0.3), 3));
    parts.push(rect(380, 512, 40, 14, 6, shade(c.b, -0.35)));
    return [shadow(400, 506, 150), group('rotate(28 400 320)', ...parts)];
  },

  vinyl: (c) => {
    const out = [shadow(404, 484, 235), circle(520, 300, 168, '#111827')];
    for (const r of [152, 138, 124, 110, 96, 82]) out.push(ring(520, 300, r, '#374151', 1.5));
    out.push(
      curve('M430 190 A150 150 0 0 1 600 176', '#ffffff', 10, { opacity: 0.12 }),
      circle(520, 300, 56, c.a),
      ring(520, 300, 40, c.c, 3),
      circle(520, 300, 7, '#f8fafc'),
      rect(120, 135, 330, 330, 10, c.b),
      circle(260, 270, 84, c.c),
      rect(290, 300, 130, 130, 0, c.a, { opacity: 0.9 }),
      rect(150, 420, 110, 10, 5, '#f8fafc', { opacity: 0.6 }),
    );
    return out;
  },

  pen: (c) =>
    [
      shadow(400, 430, 215, 12),
      group(
        'rotate(-28 400 300)',
        path('M232 286 L150 300 L232 314 Z', c.c),
        line(232, 300, 172, 300, shade(c.c, -0.45), 2),
        circle(204, 300, 3, shade(c.c, -0.45)),
        rect(222, 280, 46, 40, 14, '#111827'),
        rect(260, 274, 230, 52, 26, c.a),
        curve('M290 290 Q330 280 360 296 T440 292', shade(c.a, 0.28), 3, { opacity: 0.7 }),
        curve('M300 312 Q340 304 372 314 T450 310', shade(c.a, 0.28), 3, { opacity: 0.6 }),
        rect(380, 268, 44, 8, 3, c.c),
        rect(470, 270, 190, 60, 28, c.a),
        rect(470, 270, 18, 60, 0, c.c),
        rect(498, 260, 132, 10, 5, c.c),
        circle(624, 270, 8, c.c),
        circle(652, 300, 10, c.c),
      ),
    ],

  coin: (c) => {
    const out = [
      shadow(410, 468, 150, 12),
      circle(410, 312, 130, shade(c.a, -0.32)),
      circle(400, 300, 130, c.a),
      ring(400, 300, 123, shade(c.a, -0.14), 10),
      ring(400, 300, 106, shade(c.a, -0.22), 6, { 'stroke-dasharray': '0.1 13', 'stroke-linecap': 'round' }),
    ];
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const deg = 90 + side * (25 + i * 18);
        const a = (deg * Math.PI) / 180;
        const x = 400 + 76 * Math.cos(a);
        const y = 300 + 76 * Math.sin(a);
        out.push(ellipse(x, y, 6, 14, shade(c.a, -0.28), { transform: `rotate(${f(deg + 90 + side * 25)} ${f(x)} ${f(y)})` }));
      }
    }
    for (let k = 0; k < 8; k++) out.push(ellipse(400, 276, 9, 22, shade(c.a, -0.2), { transform: `rotate(${k * 45} 400 300)` }));
    out.push(circle(400, 300, 11, shade(c.a, -0.35)), curve('M312 238 A110 110 0 0 1 400 190', '#ffffff', 8, { opacity: 0.4 }));
    return out;
  },

  grinder: (c) => {
    const out = [
      shadow(400, 472, 145),
      rect(300, 286, 200, 172, 10, c.b),
      rect(290, 276, 220, 18, 6, shade(c.b, -0.18)),
    ];
    for (let i = 0; i < 5; i++) out.push(rect(300, 300 + i * 30, 12, 14, 0, shade(c.b, -0.22)), rect(488, 300 + i * 30, 12, 14, 0, shade(c.b, -0.22)));
    out.push(
      rect(330, 380, 140, 54, 6, shade(c.b, 0.12)),
      circle(400, 407, 9, c.a),
      path('M318 276 L300 232 Q400 214 500 232 L482 276 Z', c.a),
      ellipse(400, 232, 100, 14, shade(c.a, -0.22)),
      ellipse(380, 232, 7, 4, '#5b3a1e'),
      ellipse(412, 230, 7, 4, '#5b3a1e'),
      ellipse(440, 234, 7, 4, '#5b3a1e'),
      rect(392, 168, 16, 66, 5, shade(c.a, -0.25)),
      line(400, 178, 512, 152, shade(c.a, -0.25), 9),
      circle(400, 178, 12, c.a),
      ellipse(518, 134, 13, 22, c.b),
    );
    return out;
  },

  robot: (c) => [
    shadow(400, 488, 135),
    line(534, 340, 566, 340, '#94a3b8', 6),
    ellipse(572, 324, 8, 16, '#94a3b8'),
    ellipse(572, 356, 8, 16, '#94a3b8'),
    line(400, 150, 400, 118, '#64748b', 5),
    circle(400, 112, 10, c.c),
    rect(322, 184, 16, 36, 4, c.a),
    rect(462, 184, 16, 36, 4, c.a),
    rect(336, 150, 128, 104, 16, c.b),
    rect(352, 168, 96, 48, 10, '#1e293b'),
    circle(378, 192, 11, c.c),
    circle(422, 192, 11, c.c),
    rect(370, 226, 60, 14, 4, shade(c.b, -0.3)),
    rect(380, 254, 40, 14, 0, shade(c.b, -0.25)),
    rect(266, 276, 38, 112, 16, c.b),
    rect(496, 276, 38, 112, 16, c.b),
    rect(270, 384, 30, 22, 8, shade(c.b, -0.25)),
    rect(500, 384, 30, 22, 8, shade(c.b, -0.25)),
    rect(342, 412, 40, 50, 6, c.b),
    rect(418, 412, 40, 50, 6, c.b),
    rect(330, 456, 64, 22, 8, c.a),
    rect(406, 456, 64, 22, 8, c.a),
    rect(306, 266, 188, 150, 18, c.a),
    rect(338, 290, 124, 76, 10, c.b),
    circle(368, 318, 13, c.c),
    circle(404, 318, 13, '#22d3ee'),
    rect(430, 306, 20, 24, 4, '#22c55e'),
    line(352, 348, 448, 348, shade(c.b, -0.3), 3),
    line(352, 356, 448, 356, shade(c.b, -0.3), 3),
    circle(320, 280, 4, shade(c.a, -0.3)),
    circle(480, 280, 4, shade(c.a, -0.3)),
    circle(320, 402, 4, shade(c.a, -0.3)),
    circle(480, 402, 4, shade(c.a, -0.3)),
  ],
};

// ------------------------------------------------------------------ backgrounds
// Soft, light category tints so the illustration pops in the indigo/zinc UI.
const PALETTES = {
  electronics: { bg: ['#eef2ff', '#e2e8f0'], dot: '#a5b4fc', blob: '#c7d2fe', alt: ['#e0e7ff', '#f1f5f9'], stripe: '#c7d2fe' },
  furniture: { bg: ['#fdf8f0', '#f3e6d0'], dot: '#d6bf98', blob: '#ecdcc0', alt: ['#f4e5cc', '#fffaf2'], stripe: '#e8d3b0' },
  fashion: { bg: ['#fff1f2', '#fce4ec'], dot: '#fda4af', blob: '#fecdd3', alt: ['#ffe4e6', '#fdf2f8'], stripe: '#fecdd3' },
  books: { bg: ['#fffbeb', '#fdf0c8'], dot: '#fcd34d', blob: '#fde68a', alt: ['#fef3c7', '#fffdf5'], stripe: '#fde68a' },
  sports: { bg: ['#ecfdf5', '#d1fae5'], dot: '#6ee7b7', blob: '#a7f3d0', alt: ['#d1fae5', '#f0fdf4'], stripe: '#a7f3d0' },
  collectibles: { bg: ['#f5f3ff', '#ede9fe'], dot: '#c4b5fd', blob: '#ddd6fe', alt: ['#ede9fe', '#faf5ff'], stripe: '#ddd6fe' },
};

function background(p) {
  return (
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></linearGradient>` +
    `<pattern id="pt" width="28" height="28" patternUnits="userSpaceOnUse">${circle(14, 14, 1.6, p.dot)}</pattern></defs>` +
    rect(0, 0, 800, 600, 0, 'url(#bg)') +
    rect(0, 0, 800, 600, 0, 'url(#pt)', { opacity: 0.55 }) +
    circle(660, 110, 190, p.blob, { opacity: 0.45 }) +
    circle(120, 520, 150, p.blob, { opacity: 0.35 }) +
    ellipse(400, 300, 300, 230, '#ffffff', { opacity: 0.35 })
  );
}

function altBackground(p) {
  return (
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.alt[0]}"/><stop offset="1" stop-color="${p.alt[1]}"/></linearGradient>` +
    `<pattern id="pt" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">${rect(0, 0, 3, 22, 0, p.stripe)}</pattern></defs>` +
    rect(0, 0, 800, 600, 0, 'url(#bg)') +
    rect(0, 0, 800, 600, 0, 'url(#pt)', { opacity: 0.4 }) +
    rect(0, 470, 800, 130, 0, p.blob, { opacity: 0.45 }) +
    circle(400, 300, 250, '#ffffff', { opacity: 0.6 })
  );
}

// Alternate views: mirrored and zoomed, a close-up, or mirrored with a slight tilt.
const ALT_VIEWS = [
  'translate(400 312) scale(-1.14 1.14) translate(-400 -300)',
  'translate(412 318) scale(1.22) rotate(-6) translate(-400 -300)',
  'translate(400 306) scale(-1.06 1.06) rotate(5) translate(-400 -300)',
];

function svg(item, alt, index) {
  const p = PALETTES[item.category];
  const drawn = MOTIFS[item.motif](item.c, item.o || {});
  const art = Array.isArray(drawn) ? drawn.join('') : drawn;
  // Objects that look wrong mirrored (o.noMirror) always get the close-up view.
  const view = item.o?.noMirror ? ALT_VIEWS[1] : ALT_VIEWS[index % ALT_VIEWS.length];
  const body = alt ? altBackground(p) + group(view, art) : background(p) + art;
  return `${HEADER}${body}</svg>\n`;
}

// ------------------------------------------------------------------ manifest
// One entry per product key in src/seed/data.ts: category, motif and colours (a = main colour).
const MANIFEST = {
  // electronics
  'wireless-anc-headphones': { category: 'electronics', motif: 'headphones', c: { a: '#1f2937', b: '#4b5563', c: '#a5b4fc' } },
  'vintage-35mm-slr-camera': { category: 'electronics', motif: 'camera', c: { a: '#d1d5db', b: '#1f2937', c: '#93c5fd' } },
  'tkl-mechanical-keyboard': { category: 'electronics', motif: 'keyboard', c: { a: '#cbd5e1', b: '#f8fafc', c: '#f97316', d: '#94a3b8' }, o: { noMirror: true } },
  'amoled-gps-smartwatch': { category: 'electronics', motif: 'watch', c: { a: '#334155', b: '#1e3a8a', c: '#22d3ee' }, o: { smart: true } },
  'espresso-machine-steam-wand': { category: 'electronics', motif: 'espresso', c: { a: '#cbd5e1', b: '#334155', c: '#7c4a2d' } },
  'refurbished-14-inch-laptop': { category: 'electronics', motif: 'laptop', c: { a: '#94a3b8', b: '#0f172a', c: '#818cf8' } },
  // furniture
  'red-leather-chesterfield-sofa': { category: 'furniture', motif: 'sofa', c: { a: '#b91c1c', b: '#5b2a12' }, o: { tufted: true } },
  'grey-linen-three-seater-sofa': { category: 'furniture', motif: 'sofa', c: { a: '#9ca3af', b: '#b08550' } },
  'mid-century-walnut-lounge-chair': { category: 'furniture', motif: 'loungechair', c: { a: '#c2783a', b: '#5b3a1e', c: '#1f2937' } },
  'solid-oak-dining-table': { category: 'furniture', motif: 'table', c: { a: '#d4a76a', c: '#f8fafc' } },
  'black-brass-desk-lamp': { category: 'furniture', motif: 'lamp', c: { a: '#1f2937', b: '#c99a2e', c: '#fde68a' } },
  'vintage-teak-writing-desk': { category: 'furniture', motif: 'desk', c: { a: '#9a5b2b', c: '#d4a017' } },
  // fashion
  'charcoal-wool-overcoat': { category: 'fashion', motif: 'coat', c: { a: '#4b5563', b: '#111827', c: '#e5e7eb' } },
  'lightweight-mesh-running-shoes': { category: 'fashion', motif: 'sneaker', c: { a: '#2563eb', b: '#f8fafc', c: '#ffffff' } },
  'tan-leather-messenger-bag': { category: 'fashion', motif: 'bag', c: { a: '#b7793f', c: '#d4a017' } },
  'automatic-steel-wristwatch': { category: 'fashion', motif: 'watch', c: { a: '#d1d5db', b: '#7c4a1f', c: '#166534' }, o: { noMirror: true } },
  'maroon-silk-saree-zari': { category: 'fashion', motif: 'saree', c: { a: '#881337', c: '#d4a017' } },
  'gold-aviator-sunglasses': { category: 'fashion', motif: 'sunglasses', c: { a: '#3f6212', b: '#ca8a04' } },
  // books
  'sci-fi-trilogy-box-set': { category: 'books', motif: 'bookset', c: { b: '#0f172a', c: '#facc15' }, o: { spines: ['#1e3a8a', '#6d28d9', '#0f766e'] } },
  'first-edition-detective-novel-1962': { category: 'books', motif: 'book', c: { a: '#14532d', c: '#fbbf24' }, o: { emblem: 'magnifier' } },
  'home-barista-coffee-handbook': { category: 'books', motif: 'openbook', c: { a: '#92400e', b: '#fffbeb', c: '#78350f' }, o: { cup: true } },
  'illustrated-indian-folk-tales': { category: 'books', motif: 'bookstack', c: {}, o: { cols: ['#dc2626', '#f59e0b', '#0d9488', '#7c3aed'] } },
  'world-atlas-1958': { category: 'books', motif: 'book', c: { a: '#0f766e', c: '#fbbf24' }, o: { wide: true, emblem: 'globe' } },
  'programming-textbook-3rd-edition': { category: 'books', motif: 'book', c: { a: '#2563eb', c: '#fde047' }, o: { emblem: 'brackets', noMirror: true } },
  // sports
  'english-willow-cricket-bat': { category: 'sports', motif: 'bat', c: { a: '#ecd9a8', b: '#1f2937', c: '#16a34a' } },
  'hardtail-mountain-bike-21-speed': { category: 'sports', motif: 'bicycle', c: { a: '#ea580c', b: '#1f2937' } },
  'size-5-match-football': { category: 'sports', motif: 'football', c: { a: '#ffffff', b: '#111827' } },
  'adjustable-dumbbell-pair-24kg': { category: 'sports', motif: 'dumbbell', c: { a: '#1f2937', b: '#dc2626', c: '#9ca3af' } },
  'non-slip-yoga-mat-purple': { category: 'sports', motif: 'yogamat', c: { a: '#7c3aed', b: '#d6d3d1' } },
  'vintage-wooden-tennis-racket': { category: 'sports', motif: 'racket', c: { a: '#a16207', b: '#78350f' } },
  // collectibles
  'signed-match-cricket-ball': { category: 'collectibles', motif: 'cricketball', c: { a: '#b91c1c', b: '#fef2f2', c: '#111827' }, o: { signed: true } },
  'original-pressing-jazz-vinyl-1959': { category: 'collectibles', motif: 'vinyl', c: { a: '#2563eb', b: '#0f172a', c: '#f59e0b' } },
  'vintage-fountain-pen-gold-nib': { category: 'collectibles', motif: 'pen', c: { a: '#7f1d1d', c: '#d4a017' } },
  'silver-one-rupee-coin-1939': { category: 'collectibles', motif: 'coin', c: { a: '#d1d5db' } },
  'antique-hand-crank-coffee-grinder': { category: 'collectibles', motif: 'grinder', c: { a: '#c99a2e', b: '#7c4a1f' } },
  'tin-wind-up-toy-robot': { category: 'collectibles', motif: 'robot', c: { a: '#dc2626', b: '#cbd5e1', c: '#facc15' } },
};

// ------------------------------------------------------------------ main
const dataKeys = [...readFileSync(DATA_FILE, 'utf8').matchAll(/^\s*key:\s*'([^']+)'/gm)].map((m) => m[1]);
const missing = dataKeys.filter((k) => !MANIFEST[k]);
const extra = Object.keys(MANIFEST).filter((k) => !dataKeys.includes(k));
if (dataKeys.length === 0 || missing.length || extra.length) {
  console.error(`generate-images: manifest and data.ts disagree.`);
  if (missing.length) console.error(`  keys in data.ts with no manifest entry: ${missing.join(', ')}`);
  if (extra.length) console.error(`  manifest entries not in data.ts: ${extra.join(', ')}`);
  process.exit(1);
}
for (const key of dataKeys) {
  const item = MANIFEST[key];
  if (!MOTIFS[item.motif] || !PALETTES[item.category]) {
    console.error(`generate-images: ${key} has an unknown motif or category`);
    process.exit(1);
  }
}

// Clear out earlier runs (e.g. images of renamed keys), but only files this script wrote.
const HEADER = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">';
mkdirSync(OUT_DIR, { recursive: true });
for (const file of readdirSync(OUT_DIR)) {
  if (file.endsWith('.svg') && readFileSync(join(OUT_DIR, file), 'utf8').startsWith(HEADER)) unlinkSync(join(OUT_DIR, file));
}

let bytes = 0;
dataKeys.forEach((key, i) => {
  for (const alt of [false, true]) {
    const content = svg(MANIFEST[key], alt, i);
    writeFileSync(join(OUT_DIR, alt ? `${key}-2.svg` : `${key}.svg`), content);
    bytes += content.length;
  }
});
console.log(`generate-images: wrote ${dataKeys.length * 2} SVGs to ${OUT_DIR} (${Math.round(bytes / 1024)} KB total)`);
