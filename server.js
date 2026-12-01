/* =========================================================================
   PASO PREVIO EN SUPABASE (SQL Editor -> New query -> Run):

   create table if not exists poll_votes (
     poll_id text not null,
     voter_id text not null,
     option_index integer not null,
     updated_at timestamptz default now(),
     primary key (poll_id, voter_id)
   );
   alter table poll_votes disable row level security;

   VARIABLES EN RENDER (Tu servicio -> Environment -> Add Environment Variable):
   - SUPABASE_URL = https://TU-PROYECTO.supabase.co
   - SUPABASE_KEY = tu_anon_key_o_service_role_key
   ========================================================================= */

const express = require('express');
const fs = require('fs');
const path = require('path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const GIFEncoder = require('gif-encoder-2');

const app = express();
const PORT = process.env.PORT || 3000;

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || '';

// Respaldo en memoria si aún no has añadido las claves de Supabase en Render
const memoryVotes = new Map();

// -------------------------------------------------------------------------
// 1. CARGA AUTOMÁTICA DE FUENTES (Inter + Caveat desde Google Fonts)
// -------------------------------------------------------------------------
const loadedFonts = { Inter: false, Caveat: false };

async function loadGoogleFont(family, weight, fileName) {
  const fontPath = path.join('/tmp', fileName);
  try {
    if (!fs.existsSync(fontPath)) {
      const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}&display=swap`;
      const cssRes = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.0)' }
      });
      const cssText = await cssRes.text();
      const match = cssText.match(/url\((https:\/\/[^)]+\.ttf)\)/);
      if (match && match[1]) {
        const fontRes = await fetch(match[1]);
        if (fontRes.ok) {
          fs.writeFileSync(fontPath, Buffer.from(await fontRes.arrayBuffer()));
        }
      }
    }
    if (fs.existsSync(fontPath)) {
      GlobalFonts.registerFromPath(fontPath, family);
      loadedFonts[family] = true;
      console.log(`Fuente ${family} cargada correctamente.`);
    }
  } catch (err) {
    console.error(`Error cargando fuente ${family}:`, err.message);
  }
}

const fontsReady = Promise.all([
  loadGoogleFont('Inter', 700, 'Inter-Bold.ttf'),
  loadGoogleFont('Caveat', 700, 'Caveat-Bold.ttf')
]);

// -------------------------------------------------------------------------
// 2. UTILIDADES DE DIBUJO Y COLOR
// -------------------------------------------------------------------------
function normalizeHex(val, fallback) {
  if (!val) return fallback;
  let clean = String(val).trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(clean)) {
    clean = clean.split('').map(c => c + c).join('');
  }
  return /^[0-9A-F]{6}$/.test(clean) ? `#${clean}` : fallback;
}

function isDarkColor(hex) {
  const clean = normalizeHex(hex, '#172536').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 145;
}

function drawRoundRect(ctx, x, y, w, h, r) {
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

function sketchLine(ctx, x1, y1, x2, y2, bend = 1.2) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * bend;
  const ny = (dx / len) * bend;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(mx + nx, my + ny, x2, y2);
  ctx.stroke();
}

function setNoCacheHeaders(res, contentType) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

// -------------------------------------------------------------------------
// 3. CAPA DE DATOS PARA ENCUESTAS (SUPABASE REST API + FALLBACK EN MEMORIA)
// -------------------------------------------------------------------------
async function savePollVote(pollId, voterId, optionIndex) {
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/poll_votes?on_conflict=poll_id,voter_id`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          poll_id: pollId,
          voter_id: voterId,
          option_index: optionIndex,
          updated_at: new Date().toISOString()
        })
      });
      if (res.ok) return true;
      console.error('Supabase upsert error:', res.status, await res.text());
    } catch (err) {
      console.error('Error conectando con Supabase:', err.message);
    }
  }

  // Respaldo en memoria
  if (!memoryVotes.has(pollId)) memoryVotes.set(pollId, new Map());
  memoryVotes.get(pollId).set(voterId, optionIndex);
  return true;
}

async function getPollCounts(pollId) {
  const counts = {};
  let total = 0;

  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const url = `${SUPABASE_URL}/rest/v1/poll_votes?poll_id=eq.${encodeURIComponent(pollId)}&select=option_index`;
      const res = await fetch(url, {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`
        }
      });
      if (res.ok) {
        const rows = await res.json();
        for (const row of rows) {
          counts[row.option_index] = (counts[row.option_index] || 0) + 1;
          total++;
        }
        return { counts, total };
      }
    } catch (err) {
      console.error('Error leyendo Supabase:', err.message);
    }
  }

  // Respaldo en memoria
  const pollMap = memoryVotes.get(pollId);
  if (pollMap) {
    for (const optIdx of pollMap.values()) {
      counts[optIdx] = (counts[optIdx] || 0) + 1;
      total++;
    }
  }
  return { counts, total };
}

// -------------------------------------------------------------------------
// 4. RUTA DE ESTADO
// -------------------------------------------------------------------------
app.get('/', async (req, res) => {
  await fontsReady;
  res.send(
    `TimerStudio Server activo | Inter: ${loadedFonts.Inter ? 'OK' : 'fallback'} | Caveat: ${loadedFonts.Caveat ? 'OK' : 'fallback'} | Supabase: ${SUPABASE_URL && SUPABASE_KEY ? 'CONECTADO' : 'memoria temporal'}`
  );
});

// -------------------------------------------------------------------------
// 5. RUTA DE ENCUESTAS: REGISTRAR VOTO (/poll/vote)
// -------------------------------------------------------------------------
app.get('/poll/vote', async (req, res) => {
  const pollId = String(req.query.poll || 'default').slice(0, 64);
  const optIdx = Math.max(0, Math.min(10, parseInt(req.query.opt, 10) || 0));
  let uid = String(req.query.uid || '').trim();

  // Si el email todavía tiene la etiqueta sin sustituir (p. ej. prueba en editor), usamos la IP
  if (!uid || uid.includes('{{') || uid.includes('*|')) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'anon').split(',')[0].trim();
    uid = `ip:${ip}`;
  }

  await savePollVote(pollId, uid, optIdx);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>¡Voto registrado!</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', system-ui, -apple-system, sans-serif;
      background: #FAF8F4;
      color: #172536;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      background: #FFFFFF;
      border: 1px solid #E9E6E2;
      border-radius: 20px;
      max-width: 420px;
      width: 100%;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 12px 30px rgba(23, 37, 54, 0.08);
    }
    .badge {
      width: 64px;
      height: 64px;
      border-radius: 50%;
      background: rgba(0, 179, 181, 0.14);
      color: #00B3B5;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 18px;
    }
    h1 { font-size: 22px; font-weight: 700; margin-bottom: 10px; color: #172536; }
    p { font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 24px; }
    button {
      background: #B32442;
      color: #FAF8F4;
      border: none;
      border-radius: 12px;
      padding: 12px 24px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.15s;
    }
    button:hover { opacity: 0.92; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">
      <svg width="32" height="32" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"></path>
      </svg>
    </div>
    <h1>¡Voto registrado!</h1>
    <p>Gracias por participar. Tu respuesta se ha guardado correctamente y ya puedes cerrar esta pestaña para volver a tu correo.</p>
    <button type="button" onclick="window.close()">Cerrar pestaña</button>
  </div>
</body>
</html>`);
});

// -------------------------------------------------------------------------
// 6. RUTA DE ENCUESTAS: IMAGEN DINÁMICA EN TIEMPO REAL (/poll/image)
// -------------------------------------------------------------------------
app.get('/poll/image', async (req, res) => {
  await fontsReady;

  const pollId = String(req.query.poll || 'default').slice(0, 64);
  const optIdx = Math.max(0, parseInt(req.query.opt, 10) || 0);
  const style = String(req.query.style || 'bar-buttons');
  const label = String(req.query.label || `Opción ${optIdx + 1}`).slice(0, 80);
  const color = normalizeHex(req.query.color, '#00B3B5');
  const totalOpts = Math.max(2, Math.min(5, parseInt(req.query.total, 10) || 2));

  const { counts, total } = await getPollCounts(pollId);
  const optVotes = counts[optIdx] || 0;
  const pct = total > 0 ? Math.round((optVotes / total) * 100) : 0;

  const font = loadedFonts.Inter ? '"Inter", sans-serif' : 'sans-serif';
  const fg = isDarkColor(color) ? '#FAF8F4' : '#172536';

  let W = 520;
  let H = 82;

  if (style === 'yes-no') {
    W = 276;
    H = 136;
  } else if (style === 'smiley-rating') {
    W = 182;
    H = 172;
  } else if (style === 'color-columns') {
    W = Math.floor(552 / totalOpts);
    H = 200;
  }

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Fondo base limpio
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  if (style === 'yes-no') {
    drawRoundRect(ctx, 4, 4, W - 8, H - 8, 14);
    ctx.fillStyle = color;
    ctx.fill();

    // Texto principal
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 30px ${font}`;
    ctx.fillText(label, W / 2, H * 0.42, W - 32);

    // Barra de progreso + porcentaje
    const barX = 22;
    const barY = H * 0.72;
    const barW = W - 92;
    const barH = 10;
    drawRoundRect(ctx, barX, barY, barW, barH, 5);
    ctx.fillStyle = isDarkColor(color) ? 'rgba(250,248,244,0.28)' : 'rgba(23,37,54,0.16)';
    ctx.fill();

    if (pct > 0) {
      drawRoundRect(ctx, barX, barY, Math.max(10, (barW * pct) / 100), barH, 5);
      ctx.fillStyle = fg;
      ctx.fill();
    }

    ctx.fillStyle = fg;
    ctx.textAlign = 'right';
    ctx.font = `700 15px ${font}`;
    ctx.fillText(`${pct}%`, W - 22, barY + barH / 2 + 1);
  } else if (style === 'smiley-rating') {
    // Tarjeta exterior
    drawRoundRect(ctx, 3, 3, W - 6, H - 6, 14);
    ctx.fillStyle = '#FAF8F4';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#E9E6E2';
    ctx.stroke();

    // Círculo de la carita
    const cx = W / 2;
    const cy = 50;
    const r = 30;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    // Ojos y boca vectoriales
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - 9, cy - 5, 2.8, 0, Math.PI * 2);
    ctx.arc(cx + 9, cy - 5, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    if (optIdx === 0) {
      ctx.arc(cx, cy + 1, 12, 0.15 * Math.PI, 0.85 * Math.PI);
    } else if (optIdx === 1) {
      ctx.moveTo(cx - 10, cy + 9);
      ctx.lineTo(cx + 10, cy + 9);
    } else {
      ctx.arc(cx, cy + 16, 11, 1.15 * Math.PI, 1.85 * Math.PI);
    }
    ctx.stroke();

    // Etiqueta
    ctx.fillStyle = '#172536';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 14px ${font}`;
    ctx.fillText(label, cx, 104, W - 20);

    // Barra de progreso
    const barW = W - 32;
    drawRoundRect(ctx, 16, 122, barW, 8, 4);
    ctx.fillStyle = '#E9E6E2';
    ctx.fill();
    if (pct > 0) {
      drawRoundRect(ctx, 16, 122, Math.max(8, (barW * pct) / 100), 8, 4);
      ctx.fillStyle = color;
      ctx.fill();
    }

    // Porcentaje
    ctx.fillStyle = '#172536';
    ctx.font = `700 15px ${font}`;
    ctx.fillText(`${pct}%`, cx, 148);
  } else if (style === 'color-columns') {
    const padX = 12;
    const boxW = W - padX * 2;
    const boxH = 128;
    const boxY = 10;

    // Contenedor vertical
    drawRoundRect(ctx, padX, boxY, boxW, boxH, 12);
    ctx.fillStyle = '#FAF8F4';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#E9E6E2';
    ctx.stroke();

    // Relleno inferior proporcional
    const innerPad = 6;
    const maxFillH = boxH - innerPad * 2;
    const fillH = pct > 0 ? Math.max(14, Math.round((maxFillH * pct) / 100)) : 8;
    drawRoundRect(ctx, padX + innerPad, boxY + boxH - innerPad - fillH, boxW - innerPad * 2, fillH, 8);
    ctx.fillStyle = color;
    ctx.fill();

    // Etiqueta
    ctx.fillStyle = '#172536';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 13px ${font}`;
    ctx.fillText(label, W / 2, 158, W - 12);

    // Porcentaje
    ctx.fillStyle = color === '#FAF8F4' || color === '#E9E6E2' ? '#172536' : color;
    ctx.font = `700 17px ${font}`;
    ctx.fillText(`${pct}%`, W / 2, 182);
  } else {
    // Estilo bar-buttons (por defecto)
    drawRoundRect(ctx, 6, 4, W - 12, 44, 22);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 15px ${font}`;
    ctx.fillText(label, W / 2, 26, W - 44);

    // Barra de progreso inferior
    const barX = 14;
    const barY = 58;
    const barW = W - 76;
    const barH = 10;
    drawRoundRect(ctx, barX, barY, barW, barH, 5);
    ctx.fillStyle = '#E9E6E2';
    ctx.fill();

    if (pct > 0) {
      drawRoundRect(ctx, barX, barY, Math.max(10, (barW * pct) / 100), barH, 5);
      ctx.fillStyle = color;
      ctx.fill();
    }

    ctx.fillStyle = '#172536';
    ctx.textAlign = 'right';
    ctx.font = `700 14px ${font}`;
    ctx.fillText(`${pct}%`, W - 14, barY + barH / 2 + 1);
  }

  setNoCacheHeaders(res, 'image/png');
  res.send(canvas.toBuffer('image/png'));
});

// -------------------------------------------------------------------------
// 7. RUTA DE CUENTAS ATRÁS (/timer)
// -------------------------------------------------------------------------
const LABELS_UPPER = {
  es: ['DÍAS', 'HORAS', 'MINUTOS', 'SEGUNDOS'],
  en: ['DAYS', 'HOURS', 'MINUTES', 'SECONDS']
};

const LABELS_TITLE = {
  es: ['Días', 'Horas', 'Minutos', 'Segundos'],
  en: ['Days', 'Hours', 'Minutes', 'Seconds']
};

app.get('/timer', async (req, res) => {
  await fontsReady;

  const style = req.query.style || 'nifty';
  const endParam = req.query.end || '2026-12-31T23:59:59Z';
  const units = parseInt(req.query.units, 10) === 3 ? 3 : 4;
  const lang = LABELS_UPPER[req.query.lang] ? req.query.lang : 'es';
  const bg = normalizeHex(req.query.bg, '#FAF8F4');
  const numColor = normalizeHex(req.query.color, '#172536');
  const accentColor = normalizeHex(req.query.accent, '#B32442');
  const WIDTH = Math.min(800, Math.max(300, parseInt(req.query.w, 10) || 600));
  const HEIGHT = Math.min(400, Math.max(70, parseInt(req.query.h, 10) || 220));

  const endDate = new Date(endParam).getTime();
  const diffSeconds = Math.max(0, Math.floor((endDate - Date.now()) / 1000));

  setNoCacheHeaders(res, 'image/gif');

  const encoder = new GIFEncoder(WIDTH, HEIGHT);
  encoder.createReadStream().pipe(res);
  encoder.start();
  encoder.setRepeat(0);
  encoder.setDelay(1000);
  encoder.setQuality(10);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const totalFrames = diffSeconds === 0 ? 1 : 60;
  const sansFont = loadedFonts.Inter ? '"Inter", sans-serif' : 'sans-serif';

  for (let i = 0; i < totalFrames; i++) {
    const currentDiff = Math.max(0, diffSeconds - i);
    const days = Math.floor(currentDiff / 86400);
    const hours = units === 3
      ? Math.floor(currentDiff / 3600)
      : Math.floor((currentDiff % 86400) / 3600);
    const minutes = Math.floor((currentDiff % 3600) / 60);
    const seconds = currentDiff % 60;

    const values = (units === 3 ? [hours, minutes, seconds] : [days, hours, minutes, seconds])
      .map(v => String(v).padStart(2, '0'));

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (style === 'sketch-tiles') {
      const labels = units === 3 ? LABELS_TITLE[lang].slice(1) : LABELS_TITLE[lang];

      ctx.fillStyle = 'rgba(23, 37, 54, 0.04)';
      for (let s = 0; s < 45; s++) {
        ctx.fillRect((s * 97) % WIDTH, (s * 53) % HEIGHT, 1.5, 1.5);
      }

      const count = values.length;
      const gap = 24;
      const boxW = Math.min(116, (WIDTH - 130 - gap * (count - 1)) / count);
      const boxH = Math.min(100, HEIGHT * 0.45);
      const totalW = count * boxW + (count - 1) * gap;
      const startX = (WIDTH - totalW) / 2;
      const startY = (HEIGHT - boxH) / 2 - 18;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      values.forEach((val, idx) => {
        const bx = startX + idx * (boxW + gap);
        const cx = bx + boxW / 2;
        const midY = startY + boxH / 2;

        ctx.fillStyle = '#FFFDF9';
        ctx.fillRect(bx, startY, boxW, boxH / 2);
        ctx.fillStyle = accentColor;
        ctx.fillRect(bx, midY, boxW, boxH / 2);

        ctx.strokeStyle = numColor;
        ctx.lineWidth = 2.2;
        sketchLine(ctx, bx, startY, bx + boxW, startY, 1.1);
        sketchLine(ctx, bx + boxW, startY, bx + boxW, startY + boxH, -1.0);
        sketchLine(ctx, bx + boxW, startY + boxH, bx, startY + boxH, 1.2);
        sketchLine(ctx, bx, startY + boxH, bx, startY, -0.9);
        sketchLine(ctx, bx, midY, bx + boxW, midY, 0.7);

        ctx.fillStyle = numColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const fontFamily = loadedFonts.Caveat ? '"Caveat", cursive' : sansFont;
        const numSize = loadedFonts.Caveat ? Math.round(boxH * 0.64) : Math.round(boxH * 0.50);
        const lblSize = loadedFonts.Caveat ? Math.round(boxH * 0.30) : Math.round(boxH * 0.20);

        ctx.font = `700 ${numSize}px ${fontFamily}`;
        ctx.fillText(val, cx, midY + 2, boxW - 14);

        ctx.font = `700 ${lblSize}px ${fontFamily}`;
        ctx.fillText(labels[idx], cx, startY + boxH + 30, boxW + gap - 12);

        if (idx === Math.floor(count / 2)) {
          ctx.beginPath();
          ctx.lineWidth = 2;
          ctx.moveTo(cx - 2, startY + boxH + 2);
          ctx.bezierCurveTo(cx + 8, startY + boxH + 4, cx + 8, startY + boxH + 14, cx - 2, startY + boxH + 14);
          ctx.bezierCurveTo(cx - 8, startY + boxH + 14, cx - 6, startY + boxH + 6, cx + 2, startY + boxH + 8);
          ctx.stroke();
        }

        if (idx === count - 1) {
          ctx.lineWidth = 2.2;
          sketchLine(ctx, bx + boxW + 2, startY - 6, bx + boxW + 4, startY - 16, 0.3);
          sketchLine(ctx, bx + boxW + 7, startY - 2, bx + boxW + 15, startY - 10, 0.3);
          sketchLine(ctx, bx + boxW + 9, startY + 5, bx + boxW + 19, startY + 2, 0.3);
        }
      });

      ctx.strokeStyle = numColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(WIDTH * 0.66, HEIGHT + 4);
      ctx.bezierCurveTo(WIDTH * 0.74, HEIGHT * 0.80, WIDTH * 0.88, HEIGHT * 0.82, WIDTH * 0.87, HEIGHT * 0.91);
      ctx.bezierCurveTo(WIDTH * 0.86, HEIGHT * 0.97, WIDTH * 0.81, HEIGHT * 0.91, WIDTH * 0.84, HEIGHT * 0.83);
      ctx.bezierCurveTo(WIDTH * 0.88, HEIGHT * 0.71, WIDTH * 0.95, HEIGHT * 0.58, WIDTH + 4, HEIGHT * 0.44);
      ctx.stroke();
    } else {
      const labels = units === 3 ? LABELS_UPPER[lang].slice(1) : LABELS_UPPER[lang];
      const colWidth = WIDTH / values.length;

      values.forEach((val, idx) => {
        const cx = colWidth * idx + colWidth / 2;
        ctx.fillStyle = numColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${Math.round(HEIGHT * 0.48)}px ${sansFont}`;
        ctx.fillText(val, cx, HEIGHT * 0.42);

        ctx.fillStyle = accentColor;
        ctx.font = `700 ${Math.max(11, Math.round(HEIGHT * 0.14))}px ${sansFont}`;
        ctx.fillText(labels[idx], cx, HEIGHT * 0.78);

        if (idx < values.length - 1) {
          ctx.fillStyle = '#CBD5E1';
          ctx.fillRect(colWidth * (idx + 1), HEIGHT * 0.24, 1.5, HEIGHT * 0.3);
        }
      });
    }

    encoder.addFrame(ctx);
  }

  encoder.finish();
});

app.listen(PORT, () => console.log(`Servidor activo en el puerto ${PORT}`));
