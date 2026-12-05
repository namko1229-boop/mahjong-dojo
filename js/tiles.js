/* 麻雀牌を SVG で描く（このサイト用のオリジナル図柄）。
   TileSVG('3p') / TileSVG('5mr') / TileSVG('E') / TileSVG('back') が <svg> の文字列を返す。 */
(function (root) {
  const G = '#2c7a4b', R = '#c62f38', B = '#1d4c97', K = '#1d1d1d';
  const FONT = "'Hiragino Mincho ProN','Yu Mincho','YuMincho','Noto Serif JP','MS Mincho',serif";
  const circ = (x, y, r, c) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * .72}" fill="#fff"/>` +
    `<circle cx="${x}" cy="${y}" r="${r * .5}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * .18}" fill="#fff"/>`;
  const DARK = { [G]: '#1d5a35', [R]: '#8f1f27', [B]: '#143871' };
  const stick = (x, y, h, c, w = 10) => {
    const t = y - h / 2, d = DARK[c] || c, rx = w * .42;
    const node = yy => `<rect x="${x - w / 2 - 1.2}" y="${yy - 1.4}" width="${w + 2.4}" height="2.8" rx="1.4" fill="${d}"/>`;
    return `<rect x="${x - w / 2}" y="${t}" width="${w}" height="${h}" rx="${rx}" fill="${c}" stroke="${d}" stroke-width="1"/>` +
      node(t + 2) + node(y) + node(t + h - 2) +
      `<rect x="${x - w * .18}" y="${t + 4}" width="${w * .2}" height="${h / 2 - 6}" rx="1" fill="#fff" opacity=".45"/>` +
      `<rect x="${x - w * .18}" y="${y + 2.5}" width="${w * .2}" height="${h / 2 - 6}" rx="1" fill="#fff" opacity=".45"/>`;
  };
  const PIN = {
    1: () => `<circle cx="30" cy="37" r="19" fill="${G}"/><circle cx="30" cy="37" r="15" fill="#fff"/><circle cx="30" cy="37" r="12" fill="${R}"/><circle cx="30" cy="37" r="7" fill="#fff"/><circle cx="30" cy="37" r="4" fill="${B}"/>` +
      [0, 45, 90, 135, 180, 225, 270, 315].map(a => { const r = a * Math.PI / 180; return `<circle cx="${30 + 17 * Math.cos(r)}" cy="${37 + 17 * Math.sin(r)}" r="1.6" fill="#fff"/>`; }).join(''),
    2: () => circ(30, 20, 11, G) + circ(30, 54, 11, B),
    3: () => circ(15, 16, 9, B) + circ(30, 37, 9, R) + circ(45, 58, 9, G),
    4: () => circ(18, 21, 9.5, B) + circ(42, 21, 9.5, G) + circ(18, 53, 9.5, G) + circ(42, 53, 9.5, B),
    5: (red) => circ(17, 18, 8.5, red ? R : B) + circ(43, 18, 8.5, red ? R : G) + circ(30, 37, 8.5, R) + circ(17, 56, 8.5, red ? R : G) + circ(43, 56, 8.5, red ? R : B),
    6: () => circ(18, 15, 8, G) + circ(42, 15, 8, G) + [[18, 40], [42, 40], [18, 60], [42, 60]].map(([x, y]) => circ(x, y, 8, R)).join(''),
    7: () => circ(14, 12, 7, G) + circ(30, 19, 7, G) + circ(46, 26, 7, G) + [[18, 44], [42, 44], [18, 62], [42, 62]].map(([x, y]) => circ(x, y, 7.5, R)).join(''),
    8: () => [13, 30, 47, 64].map(y => circ(18, y, 7.5, B) + circ(42, y, 7.5, B)).join(''),
    9: () => [[16, B], [37, R], [58, G]].map(([y, c]) => circ(14, y, 7.2, c) + circ(30, y, 7.2, c) + circ(46, y, 7.2, c)).join(''),
  };
  const SOU = {
    1: () => /* 孔雀：扇の尾羽・白い首・斑点の胴・赤い脚 */
      `<path d="M30,43 L5.7,38.4 L9.3,36.3 L6.8,32.3 L10.6,31.1 L8.8,26.6 L12.6,26.4 L11.5,21.4 L15.3,22.3 L14.8,17.1 L18.5,18.9 L18.8,13.7 L22.1,16.4 L23.1,11.3 L26.0,14.8 L27.7,10.2 L30.0,14.3 L32.3,10.2 L34.0,14.8 L36.9,11.3 L37.9,16.4 L41.2,13.7 L41.5,18.9 L45.2,17.1 L44.7,22.3 L48.5,21.4 L47.4,26.4 L51.2,26.6 L49.4,31.1 L53.2,32.3 L50.7,36.3 L54.3,38.4 Z" fill="${G}"/>` +
      `<path d="M25.3 36.2 A2.3 2.3 0 1 0 25.3 39.2" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M29.2 32.1 A2.3 2.3 0 1 0 29.2 35.1" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M34.2 32.1 A2.3 2.3 0 1 0 34.2 35.1" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M38.1 36.2 A2.3 2.3 0 1 0 38.1 39.2" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M20.7 32.0 A2.3 2.3 0 1 0 20.7 35.0" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M24.3 26.7 A2.3 2.3 0 1 0 24.3 29.7" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M29.1 23.9 A2.3 2.3 0 1 0 29.1 26.9" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M34.3 23.9 A2.3 2.3 0 1 0 34.3 26.9" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M39.1 26.7 A2.3 2.3 0 1 0 39.1 29.7" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M42.7 32.0 A2.3 2.3 0 1 0 42.7 35.0" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M16.0 27.7 A2.3 2.3 0 1 0 16.0 30.7" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M20.1 21.2 A2.3 2.3 0 1 0 20.1 24.2" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M25.6 17.0 A2.3 2.3 0 1 0 25.6 20.0" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M31.7 15.5 A2.3 2.3 0 1 0 31.7 18.5" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M37.8 17.0 A2.3 2.3 0 1 0 37.8 20.0" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M43.3 21.2 A2.3 2.3 0 1 0 43.3 24.2" stroke="#fff" stroke-width="1.3" fill="none"/><path d="M47.4 27.7 A2.3 2.3 0 1 0 47.4 30.7" stroke="#fff" stroke-width="1.3" fill="none"/>` +
      `<ellipse cx="29" cy="54" rx="16" ry="9.5" fill="${K}"/>` +
      `<circle cx="19" cy="48" r="1.5" fill="#fff"/><circle cx="24" cy="48" r="1.5" fill="#fff"/><circle cx="29" cy="48" r="1.5" fill="#fff"/><circle cx="34" cy="48" r="1.5" fill="#fff"/><circle cx="39" cy="48" r="1.5" fill="#fff"/><circle cx="16.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="21.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="26.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="31.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="36.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="41.5" cy="52.5" r="1.5" fill="#fff"/><circle cx="19" cy="57" r="1.5" fill="#fff"/><circle cx="24" cy="57" r="1.5" fill="#fff"/><circle cx="29" cy="57" r="1.5" fill="#fff"/><circle cx="34" cy="57" r="1.5" fill="#fff"/><circle cx="39" cy="57" r="1.5" fill="#fff"/><circle cx="23" cy="61" r="1.5" fill="#fff"/><circle cx="28" cy="61" r="1.5" fill="#fff"/><circle cx="33" cy="61" r="1.5" fill="#fff"/>` +
      `<path d="M23 46 C31 40 42 46 33 56" stroke="${K}" stroke-width="6.4" fill="none" stroke-linecap="round"/>` +
      `<path d="M23 46 C31 40 42 46 33 56" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>` +
      `<circle cx="22.5" cy="46" r="3.4" fill="#fff" stroke="${K}" stroke-width="1"/><circle cx="21.6" cy="45.3" r=".8" fill="${K}"/>` +
      `<path d="M19.6 44.6 L13.5 42 L19.6 47.2 Z" fill="${R}"/>` +
      `<path d="M25 63 L23 71.5 M23 71.5 L19.5 72.5 M23 71.5 L25.5 73 M34 63 L36 71.5 M36 71.5 L32.5 72.5 M36 71.5 L39 72.8" stroke="${R}" stroke-width="1.8" stroke-linecap="round" fill="none"/>`,
    2: () => stick(30, 21, 27, G, 12) + stick(30, 54, 27, B, 12),
    3: () => stick(30, 21, 27, G, 11) + stick(17, 54, 27, B, 11) + stick(43, 54, 27, B, 11),
    4: () => stick(17, 21, 27, G, 11) + stick(43, 21, 27, B, 11) + stick(17, 54, 27, B, 11) + stick(43, 54, 27, G, 11),
    5: (red) => [[15, 20], [45, 20], [15, 55], [45, 55]].map(([x, y], i) => stick(x, y, 25, red ? R : (i === 0 || i === 3 ? G : B), 10)).join('') + stick(30, 37.5, 25, R, 10),
    6: () => [13, 30, 47].map(x => stick(x, 21, 27, G, 10) + stick(x, 54, 27, B, 10)).join(''),
    7: () => stick(30, 14, 18, R, 9) + [13, 30, 47].map(x => stick(x, 37, 18, G, 9) + stick(x, 60, 18, B, 9)).join(''),
    8: () => { /* 外側は縦、内側は上段が「∧」、下段が「∨」で、端どうしがつながる */
      const r = (x, y, ang, c) => `<g transform="rotate(${ang} ${x} ${y})">${stick(x, y, 30, c, 7)}</g>`;
      return r(21, 20.5, 35, G) + r(39, 20.5, -35, G) + stick(10.5, 21, 28, G, 8) + stick(49.5, 21, 28, G, 8) +
        r(21, 54.5, -35, B) + r(39, 54.5, 35, B) + stick(10.5, 54, 28, B, 8) + stick(49.5, 54, 28, B, 8);
    },
    9: () => [14, 37, 60].map((y, r) => stick(13, y, 19, G, 9.5) + stick(30, y, 19, R, 9.5) + stick(47, y, 19, B, 9.5)).join(''),
  };
  const MAN = ['一', '二', '三', '四', '伍', '六', '七', '八', '九'];
  const HON = { E: ['東', K], S: ['南', K], W: ['西', K], N: ['北', K], F: ['發', G], C: ['中', R] };

  function face(code) {
    if (code === 'back') return '';
    const red = code.endsWith('r');
    const b = red ? code.slice(0, -1) : code;
    if (b === 'P') return `<rect x="12" y="12" width="36" height="50" rx="3" fill="none" stroke="${B}" stroke-width="3"/>`;
    if (HON[b]) return `<text x="30" y="51" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="36" fill="${HON[b][1]}">${HON[b][0]}</text>`;
    const n = +b[0], s = b[1];
    if (s === 'm') return `<text x="30" y="31" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="25" fill="${red ? R : K}">${MAN[n - 1]}</text>` +
      `<text x="30" y="64" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="25" fill="${R}">萬</text>`;
    if (s === 'p') return PIN[n](red);
    if (s === 's') return SOU[n](red);
    return '';
  }
  /* opts: {w: 幅px, rot: true で横向き, dim: true で薄く, cls: クラス名, title} */
  function TileSVG(code, opts = {}) {
    const w = opts.w || 34, h = Math.round(w * 80 / 60);
    const back = code === 'back';
    const body = `<rect x="2" y="7" width="56" height="71" rx="7" fill="${back ? '#1f5d3c' : '#d6cbb1'}"/>` +
      `<rect x="2" y="2" width="56" height="71" rx="7" fill="${back ? '#2f8a58' : '#fdfaf1'}" stroke="${back ? '#1c4f33' : '#9d927c'}" stroke-width="1.6"/>` +
      `<g>${face(code)}</g>`;
    const vb = '0 0 60 80';
    const tt = opts.title ? `<title>${opts.title}</title>` : '';
    if (opts.rot) {
      return `<svg class="tsvg rot ${opts.cls || ''}" width="${h}" height="${w}" viewBox="0 0 80 60" role="img" style="${opts.dim ? 'opacity:.45' : ''}">${tt}<g transform="translate(80 0) rotate(90)">${body}</g></svg>`;
    }
    return `<svg class="tsvg ${opts.cls || ''}" width="${w}" height="${h}" viewBox="${vb}" role="img" style="${opts.dim ? 'opacity:.45' : ''}">${tt}${body}</svg>`;
  }
  root.TileSVG = TileSVG;
})(typeof window !== 'undefined' ? window : globalThis);
