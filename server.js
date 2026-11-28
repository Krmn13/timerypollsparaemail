const express = require('express');
const { createCanvas } = require('@napi-rs/canvas');
const GIFEncoder = require('gif-encoder-2');

const app = express();
const PORT = process.env.PORT || 3000;

const LANG_LABELS = {
  es: ['DÍAS', 'HORAS', 'MINUTOS', 'SEGUNDOS'],
  en: ['DAYS', 'HOURS', 'MINUTES', 'SECONDS']
};

const GRADIENTS = {
  'vino-noche': ['#B32442', '#5F1E3A', '#172536'],
  'turquesa-noche': ['#00B3B5', '#0D5E70', '#172536'],
  'vino-turquesa': ['#B32442', '#172536', '#00B3B5'],
  'arena-marfil': ['#E9E6E2', '#F3F0EB', '#FAF8F4']
};

function sanitizeHex(val, fallback) {
  if (!val) return fallback;
  const clean = String(val).replace('#', '').trim();
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? '#' + clean : fallback;
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function getParts(diff, units, labels) {
  const s = Math.max(0, Math.floor(diff));
  if (units === 3) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return [
      { val: String(h).padStart(2, '0'), label: labels[1], ratio: h === 0 ? 0 : ((h % 24) / 24 || 1) },
      { val: String(m).padStart(2, '0'), label: labels[2], ratio: m / 60 },
      { val: String(sec).padStart(2, '0'), label: labels[3], ratio: sec / 60 }
    ];
  }
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [
    { val: String(d).padStart(2, '0'), label: labels[0], ratio: Math.min(1, d / 30) },
    { val: String(h).padStart(2, '0'), label: labels[1], ratio: h / 24 },
    { val: String(m).padStart(2, '0'), label: labels[2], ratio: m / 60 },
    { val: String(sec).padStart(2, '0'), label: labels[3], ratio: sec / 60 }
  ];
}

function drawFrame(ctx, cfg, diff) {
  const { W, H, style, bg, color, accent, units, labels, title, grad } = cfg;
  const parts = getParts(diff, units, labels);
  const count = parts.length;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  if (grad && GRADIENTS[grad]) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, GRADIENTS[grad][0]);
    g.addColorStop(0.5, GRADIENTS[grad][1]);
    g.addColorStop(1, GRADIENTS[grad][2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  if (style === 'big-hours-grid') {
    const topPad = title ? Math.round(H * 0.16) : Math.round(H * 0.09);
    if (title) {
      ctx.fillStyle = '#FAF8F4';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, W / 2, topPad * 0.54);
    }
    const gridW = Math.min(W * 0.8, 480);
    const gridH = H - topPad - Math.round(H * 0.09);
    const gx = (W - gridW) / 2;
    const gap = 7;
    const leftW = Math.round(gridW * 0.64);
    const rightX = gx + leftW + gap;
    const rightW = gridW - leftW - gap;
    const leftLblH = Math.round(gridH * 0.27);
    const leftNumH = gridH - leftLblH - gap;

    roundRect(ctx, gx, topPad, leftW, leftNumH, 7);
    ctx.fillStyle = accent; ctx.fill();
    ctx.fillStyle = color; ctx.font = `bold ${Math.round(leftNumH * 0.66)}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(parts[0].val, gx + leftW / 2, topPad + leftNumH / 2);

    roundRect(ctx, gx, topPad + leftNumH + gap, leftW, leftLblH, 7);
    ctx.fillStyle = accent; ctx.fill();
    ctx.fillStyle = color; ctx.font = 'bold 16px sans-serif';
    ctx.fillText(parts[0].label, gx + leftW / 2, topPad + leftNumH + gap + leftLblH / 2);

    const rest = parts.slice(1);
    const slotH = (gridH - gap * (rest.length - 1)) / rest.length;
    rest.forEach((p, idx) => {
      const sy = topPad + idx * (slotH + gap);
      const subLblH = Math.round(slotH * 0.3);
      const subNumH = slotH - subLblH - 4;
      roundRect(ctx, rightX, sy, rightW, subNumH, 6);
      ctx.fillStyle = accent; ctx.fill();
      ctx.fillStyle = color; ctx.font = `bold ${Math.round(subNumH * 0.68)}px sans-serif`;
      ctx.fillText(p.val, rightX + rightW / 2, sy + subNumH / 2);
      roundRect(ctx, rightX, sy + subNumH + 4, rightW, subLblH, 5);
      ctx.fillStyle = accent; ctx.fill();
      ctx.fillStyle = color; ctx.font = 'bold 10px sans-serif';
      ctx.fillText(p.label, rightX + rightW / 2, sy + subNumH + 4 + subLblH / 2);
    });
    return;
  }

  if (style === 'neon-gauges' || style === 'progress-rings' || style === 'multi-arcs' || style === 'neon-dark') {
    const r = Math.min(62, H * 0.36, (W - 40) / (count * 2.25));
    const spacing = (W - 36) / count;
    const cy = H * 0.45;
    const multi = ['#B32442', '#00B3B5', '#172536', '#C88A3B'];
    parts.forEach((p, i) => {
      const cx = 18 + spacing * i + spacing / 2;
      const rc = style === 'multi-arcs' ? multi[i % 4] : accent;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = style === 'neon-gauges' ? '#9CA3AF' : '#E9E6E2';
      ctx.lineWidth = style === 'neon-gauges' ? 7 : 5; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r * (style === 'neon-gauges' ? 0.78 : 1), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, p.ratio));
      ctx.strokeStyle = rc; ctx.lineWidth = 5; ctx.stroke();
      ctx.fillStyle = color; ctx.font = `bold ${Math.round(r * 0.6)}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.val, cx, cy);
      ctx.fillStyle = style === 'neon-gauges' ? '#FAF8F4' : rc;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(p.label, cx, cy + r + 18);
    });
    return;
  }

  // Resto de estilos (nifty-classic, sketch-tiles, flip-dark, color-blocks, tech-boxes, etc.)
  const colW = W / count;
  parts.forEach((p, i) => {
    const cx = colW * i + colW / 2;
    if (style === 'sketch-tiles' || style === 'flip-dark' || style === 'color-blocks' || style === 'tech-boxes') {
      const bw = Math.min(110, colW - 18);
      const bh = Math.min(88, H * 0.6);
      roundRect(ctx, cx - bw / 2, H * 0.14, bw, bh, 8);
      ctx.fillStyle = style === 'tech-boxes' ? 'rgba(250,248,244,0.06)' : accent;
      ctx.fill();
      if (style === 'tech-boxes') {
        ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.stroke();
      }
    }
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.min(48, Math.round(H * 0.46))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.val, cx, H * 0.42);
    ctx.fillStyle = style === 'nifty-classic' || style === 'tech-boxes' ? accent : color;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(p.label, cx, H * 0.8);
    if (style === 'nifty-classic' && i < count - 1) {
      ctx.fillStyle = '#00B3B5';
      ctx.fillRect(Math.round(colW * (i + 1)), H * 0.24, 1.5, H * 0.34);
    }
  });
}

app.get('/', (req, res) => res.send('TimerStudio Pro Server activo.'));

app.get('/timer', (req, res) => {
  try {
    const W = Math.min(800, Math.max(300, parseInt(req.query.w, 10) || 592));
    const H = Math.min(400, Math.max(60, parseInt(req.query.h, 10) || 87));
    const units = req.query.units === '3' ? 3 : 4;
    let labels = LANG_LABELS[req.query.lang] || LANG_LABELS.es;
    if (req.query.lang === 'custom' && req.query.labels) {
      const custom = String(req.query.labels).split(',').slice(0, 4);
      if (custom.length === 4) labels = custom.map(s => s.trim().toUpperCase().slice(0, 10));
    }

    const cfg = {
      W, H, units, labels,
      style: req.query.style || 'nifty-classic',
      bg: sanitizeHex(req.query.bg, '#FAF8F4'),
      color: sanitizeHex(req.query.color, '#172536'),
      accent: sanitizeHex(req.query.accent, '#B32442'),
      title: req.query.title ? String(req.query.title).slice(0, 48) : '',
      grad: req.query.grad || ''
    };

    const endMs = new Date(req.query.end || '2026-12-31T23:59:59Z').getTime();
    const diff = Number.isNaN(endMs) ? 0 : Math.max(0, Math.floor((endMs - Date.now()) / 1000));

    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const encoder = new GIFEncoder(W, H);
    encoder.createReadStream().pipe(res);
    encoder.start();
    encoder.setRepeat(0);
    encoder.setDelay(1000);
    encoder.setQuality(10);

    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    const frames = diff === 0 ? 1 : 60;

    for (let i = 0; i < frames; i++) {
      drawFrame(ctx, cfg, Math.max(0, diff - i));
      encoder.addFrame(ctx);
    }
    encoder.finish();
  } catch (err) {
    console.error(err);
    res.status(500).send('Error generando GIF');
  }
});

app.listen(PORT, () => console.log(`TimerStudio Pro Server en puerto ${PORT}`));
