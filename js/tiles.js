/* 麻雀牌を SVG で描く（このサイト用のオリジナル図柄）。
   TileSVG('3p') / TileSVG('5mr') / TileSVG('E') / TileSVG('back') が <svg> の文字列を返す。 */
(function (root) {
  const G = '#2c7a4b', R = '#c62f38', B = '#1d4c97', K = '#1d1d1d';
  const FONT = "'Hiragino Mincho ProN','Yu Mincho','YuMincho','Noto Serif JP','MS Mincho',serif";
  const circ = (x, y, r, c) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * .72}" fill="#fff"/>` +
    `<circle cx="${x}" cy="${y}" r="${r * .5}" fill="${c}"/><circle cx="${x}" cy="${y}" r="${r * .18}" fill="#fff"/>`;
  const stick = (x, y, h, c, w = 8) => {
    const t = y - h / 2;
    return `<rect x="${x - w / 2}" y="${t}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/>` +
      `<rect x="${x - w / 2 - .8}" y="${y - 1}" width="${w + 1.6}" height="2" rx="1" fill="${c}" opacity=".9"/>` +
      `<line x1="${x}" y1="${t + 2.5}" x2="${x}" y2="${t + h - 2.5}" stroke="#fff" stroke-width="1.2" opacity=".55"/>`;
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
    1: () => `<ellipse cx="30" cy="36" rx="14" ry="20" fill="${G}"/><ellipse cx="30" cy="36" rx="9" ry="14" fill="#fff"/>` +
      `<circle cx="30" cy="27" r="5" fill="${R}"/><path d="M22 44 Q30 60 38 44" stroke="${R}" stroke-width="3.2" fill="none" stroke-linecap="round"/>` +
      `<path d="M30 16 L30 8 M24 18 L20 11 M36 18 L40 11" stroke="${G}" stroke-width="2.6" stroke-linecap="round"/>`,
    2: () => stick(30, 21, 24, G) + stick(30, 54, 24, B),
    3: () => stick(30, 21, 24, B) + stick(18, 54, 24, G) + stick(42, 54, 24, G),
    4: () => stick(18, 21, 24, G) + stick(42, 21, 24, B) + stick(18, 54, 24, B) + stick(42, 54, 24, G),
    5: (red) => [[16, 20], [44, 20], [16, 55], [44, 55]].map(([x, y], i) => stick(x, y, 23, red ? R : (i % 3 ? B : G))).join('') + stick(30, 37, 23, R),
    6: () => [15, 30, 45].map(x => stick(x, 21, 24, G) + stick(x, 54, 24, B)).join(''),
    7: () => stick(30, 14, 17, R) + [15, 30, 45].map(x => stick(x, 37, 17, G) + stick(x, 60, 17, G)).join(''),
    8: () => {
      const s = (x, y, ang, c) => `<g transform="rotate(${ang} ${x} ${y})">${stick(x, y, 24, c, 6)}</g>`;
      return s(12, 21, 0, G) + s(22, 21, 22, G) + s(38, 21, -22, G) + s(48, 21, 0, G) +
        s(12, 54, 0, B) + s(22, 54, -22, B) + s(38, 54, 22, B) + s(48, 54, 0, B);
    },
    9: () => [14, 37, 60].map(y => stick(14, y, 18, G) + stick(30, y, 18, R) + stick(46, y, 18, B)).join(''),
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
