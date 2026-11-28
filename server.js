const express = require('express');
const fs = require('fs');
const path = require('path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const GIFEncoder = require('gif-encoder-2');

const app = express();
const PORT = process.env.PORT || 3000;

// Descargar y registrar la fuente manuscrita Caveat al arrancar
const FONT_PATH = path.join('/tmp', 'Caveat-Bold.ttf');
async function loadFont() {
  try {
    if (!fs.existsSync(FONT_PATH)) {
      const res = await fetch('https://raw.githubusercontent.com/google/fonts/main/ofl/caveat/static/Caveat-Bold.ttf');
      if (res.ok) {
        const buffer = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(FONT_PATH, buffer);
      }
    }
    if (fs.existsSync(FONT_PATH)) {
      GlobalFonts.registerFromPath(FONT_PATH, 'Caveat');
      console.log('Fuente Caveat cargada correctamente.');
    }
  } catch (err) {
    console.error('No se pudo cargar Caveat:', err.message);
  }
}
loadFont();

const LABELS_UPPER = {
  es: ['DÍAS', 'HORAS', 'MINUTOS', 'SEGUNDOS'],
  en: ['DAYS', 'HOURS', 'MINUTES', 'SECONDS']
};

const LABELS_TITLE = {
  es: ['Días', 'Horas', 'Minutos', 'Segundos'],
  en: ['Days', 'Hours', 'Minutes', 'Seconds']
};

// Línea con ligero trazo manual (determinista para que no parpadee en el GIF)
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

app.get('/', (req, res) => {
  res.send('TimerStudio Server activo.');
});

app.get('/timer', (req, res) => {
  const style = req.query.style || 'nifty';
  const endParam = req.query.end || '2026-12-31T23:59:59Z';
  const units = parseInt(req.query.units, 10) === 3 ? 3 : 4;
  const lang = LABELS_UPPER[req.query.lang] ? req.query.lang : 'es';
  const bg = `#${(req.query.bg || 'FAF8F4').replace('#', '')}`;
  const numColor = `#${(req.query.color || '172536').replace('#', '')}`;
  const accentColor = `#${(req.query.accent || 'FCE6CD').replace('#', '')}`;
  const WIDTH = Math.min(800, Math.max(300, parseInt(req.query.w, 10) || 600));
  const HEIGHT = Math.min(400, Math.max(70, parseInt(req.query.h, 10) || 220));

  const endDate = new Date(endParam).getTime();
  const now = Date.now();
  const diffSeconds = Math.max(0, Math.floor((endDate - now) / 1000));

  res.setHeader('Content-Type', 'image/gif');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const encoder = new GIFEncoder(WIDTH, HEIGHT);
  encoder.createReadStream().pipe(res);
  encoder.start();
  encoder.setRepeat(0);
  encoder.setDelay(1000);
  encoder.setQuality(10);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const totalFrames = diffSeconds === 0 ? 1 : 60;

  for (let i = 0; i < totalFrames; i++) {
    const currentDiff = Math.max(0, diffSeconds - i);
    const days = Math.floor(currentDiff / 86400);
    const hours = units === 3
      ? Math.floor(currentDiff / 3600)
      : Math.floor((currentDiff % 86400) / 3600);
    const minutes = Math.floor((currentDiff % 3600) / 60);
    const seconds = currentDiff % 60;

    const values = units === 3
      ? [hours, minutes, seconds].map(v => String(v).padStart(2, '0'))
      : [days, hours, minutes, seconds].map(v => String(v).padStart(2, '0'));

    // Fondo
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (style === 'sketch-tiles') {
      const labels = units === 3 ? LABELS_TITLE[lang].slice(1) : LABELS_TITLE[lang];

      // Textura sutil de papel (fija en todos los fotogramas)
      ctx.fillStyle = 'rgba(23, 37, 54, 0.04)';
      for (let s = 0; s < 45; s++) {
        const sx = ((s * 97) % WIDTH);
        const sy = ((s * 53) % HEIGHT);
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }

      const count = values.length;
      const gap = 18;
      const boxW = Math.min(118, (WIDTH - 140 - gap * (count - 1)) / count);
      const boxH = Math.min(104, HEIGHT * 0.47);
      const totalW = count * boxW + (count - 1) * gap;
      const startX = (WIDTH - totalW) / 2 - 14;
      const startY = (HEIGHT - boxH) / 2 - 18;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      values.forEach((val, idx) => {
        const bx = startX + idx * (boxW + gap);
        const cx = bx + boxW / 2;
        const midY = startY + boxH / 2;

        // Mitad superior clara y mitad inferior melocotón
        ctx.fillStyle = '#FFFDF9';
        ctx.fillRect(bx, startY, boxW, boxH / 2);
        ctx.fillStyle = accentColor;
        ctx.fillRect(bx, midY, boxW, boxH / 2);

        // Bordes dibujados a mano
        ctx.strokeStyle = numColor;
        ctx.lineWidth = 2.2;
        sketchLine(ctx, bx, startY, bx + boxW, startY, 1.1);
        sketchLine(ctx, bx + boxW, startY, bx + boxW, startY + boxH, -1.0);
        sketchLine(ctx, bx + boxW, startY + boxH, bx, startY + boxH, 1.2);
        sketchLine(ctx, bx, startY + boxH, bx, startY, -0.9);
        // Línea divisoria central
        sketchLine(ctx, bx, midY, bx + boxW, midY, 0.7);

        // Número manuscrito
        ctx.fillStyle = numColor;
        ctx.font = `bold ${Math.round(boxH * 0.64)}px "Caveat", cursive, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(val, cx, midY + 2);

        // Etiqueta manuscrita
        ctx.font = `bold ${Math.round(boxH * 0.30)}px "Caveat", cursive, sans-serif`;
        ctx.fillText(labels[idx], cx, startY + boxH + 30);

        // Pequeño bucle debajo de la caja central
        if (idx === Math.floor(count / 2)) {
          ctx.beginPath();
          ctx.lineWidth = 2;
          ctx.moveTo(cx - 2, startY + boxH + 2);
          ctx.bezierCurveTo(cx + 8, startY + boxH + 4, cx + 8, startY + boxH + 14, cx - 2, startY + boxH + 14);
          ctx.bezierCurveTo(cx - 8, startY + boxH + 14, cx - 6, startY + boxH + 6, cx + 2, startY + boxH + 8);
          ctx.stroke();
        }

        // 3 rayitas decorativas en la esquina superior derecha de la última caja
        if (idx === count - 1) {
          ctx.lineWidth = 2.2;
          sketchLine(ctx, bx + boxW + 2, startY - 6, bx + boxW + 4, startY - 16, 0.3);
          sketchLine(ctx, bx + boxW + 7, startY - 2, bx + boxW + 15, startY - 10, 0.3);
          sketchLine(ctx, bx + boxW + 9, startY + 5, bx + boxW + 19, startY + 2, 0.3);
        }
      });

      // Garabato curvo en la esquina inferior derecha
      ctx.strokeStyle = numColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(WIDTH * 0.64, HEIGHT + 4);
      ctx.bezierCurveTo(WIDTH * 0.72, HEIGHT * 0.78, WIDTH * 0.87, HEIGHT * 0.80, WIDTH * 0.86, HEIGHT * 0.90);
      ctx.bezierCurveTo(WIDTH * 0.85, HEIGHT * 0.96, WIDTH * 0.80, HEIGHT * 0.90, WIDTH * 0.83, HEIGHT * 0.82);
      ctx.bezierCurveTo(WIDTH * 0.87, HEIGHT * 0.70, WIDTH * 0.94, HEIGHT * 0.58, WIDTH + 4, HEIGHT * 0.44);
      ctx.stroke();
    } else {
      // Estilo Nifty Clásico y respaldo general
      const labels = units === 3 ? LABELS_UPPER[lang].slice(1) : LABELS_UPPER[lang];
      const colWidth = WIDTH / values.length;

      values.forEach((val, idx) => {
        const cx = colWidth * idx + colWidth / 2;
        ctx.fillStyle = numColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `bold ${Math.round(HEIGHT * 0.48)}px sans-serif`;
        ctx.fillText(val, cx, HEIGHT * 0.42);

        ctx.fillStyle = accentColor;
        ctx.font = `bold ${Math.max(11, Math.round(HEIGHT * 0.14))}px sans-serif`;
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
