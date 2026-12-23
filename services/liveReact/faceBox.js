/**
 * The selfie box, arranged in the app's Review (23 Dec 2026, Mosh: "changeable
 * during editing… like the FlowCast vlog section"): dragged anywhere, pinched to
 * any size, rounded or circle, border + colour, shadow, or swapped (you fill the
 * frame and the video sits in the box).
 *
 * options.faceBox = { x, y (centre, 0…1), w (share of the frame's width),
 *                     circle, border, color: 'RRGGBB', shadow, swapped }
 * No faceBox = the box as it always was (watchPiece in renderService.js).
 *
 * geometry() is the same sum in the apps (RantFaceBox.swift, RantFaceBox.kt), so
 * the editor shows what the video will look like. Change all three together.
 * Numbers are FlowCast's (DualCameraRecorder.swift).
 */
const MIN_W = 0.12, MAX_W = 0.85, MAX_H = 0.9, RADIUS = 0.12, BORDER = 0.045;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const even0 = (n) => Math.max(0, Math.round(n / 2) * 2);
const f3 = (n) => Number(n).toFixed(3);

/** What the phone sent, made safe for ffmpeg (null = nothing usable, use the standard box). */
function clean(b) {
  if (!b || typeof b !== 'object') return null;
  if (![b.x, b.y, b.w].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return {
    x: clamp(b.x, 0, 1), y: clamp(b.y, 0, 1), w: clamp(b.w, MIN_W, MAX_W),
    circle: b.circle === true, border: b.border === true, shadow: b.shadow === true, swapped: b.swapped === true,
    color: /^[0-9a-f]{6}$/i.test(b.color || '') ? b.color : 'FFFFFF',
  };
}

/** Where the box lands on a cw×ch frame, in whole even pixels. */
function geometry(b, cw, ch) {
  const aspect = b.circle ? 1 : b.swapped ? ch / cw : 4 / 3;
  let w = b.w * cw;
  if (w * aspect > ch * MAX_H) w = (ch * MAX_H) / aspect;
  const bw = even(w), bh = even(w * aspect);
  const x = even0(clamp(b.x * cw - bw / 2, 0, cw - bw));
  const y = even0(clamp(b.y * ch - bh / 2, 0, ch - bh));
  const line = b.border ? even(bw * BORDER) : 0;
  const radius = b.circle ? bw / 2 : bw * RADIUS;
  return { x, y, w: bw, h: bh, line, radius, iw: bw - 2 * line, ih: bh - 2 * line, iradius: Math.max(0, radius - line) };
}

/** 0…1 inside a smooth-edged rounded box of w×h whose corner sits at (ox, oy). */
function shape(w, h, r, ox = 0, oy = 0) {
  const ax = `max(abs(X+0.5-${f3(ox + w / 2)})-${f3(w / 2 - r)},0)`;
  const ay = `max(abs(Y+0.5-${f3(oy + h / 2)})-${f3(h / 2 - r)},0)`;
  return `clip(${f3(r + 0.5)}-hypot(${ax},${ay}),0,1)`;
}

/** Draws the box's cut-out shape, its border and its shadow once per render. */
async function art(b, g, base, run) {
  const still = (size, filter, file, what) =>
    run(['-y', '-f', 'lavfi', '-i', `color=black:s=${size}:r=1:d=1,${filter}`, '-frames:v', '1', file], what);
  const out = { mask: `${base}-mask.png` };
  await still(`${g.iw}x${g.ih}`, `format=gray,geq=lum='255*${shape(g.iw, g.ih, g.iradius)}'`, out.mask, 'selfie shape');
  if (g.line) {
    const [r, gr, bl] = [0, 2, 4].map((i) => parseInt(b.color.slice(i, i + 2), 16));
    out.border = `${base}-border.png`;
    await still(`${g.w}x${g.h}`, `format=rgba,geq=r=${r}:g=${gr}:b=${bl}:a='255*${shape(g.w, g.h, g.radius)}'`, out.border, 'selfie border');
  }
  if (b.shadow) {
    const sigma = Math.max(8, g.w * 0.06);
    out.pad = even(sigma * 3);
    out.drop = even(Math.max(6, g.w * 0.04));
    out.shadow = `${base}-shadow.png`;
    await still(`${g.w + 2 * out.pad}x${g.h + 2 * out.pad}`,
      `format=rgba,geq=r=0:g=0:b=0:a='115*${shape(g.w, g.h, g.radius, out.pad, out.pad)}',gblur=sigma=${f3(sigma)}:steps=3`, out.shadow, 'selfie shadow');
  }
  return out;
}

/**
 * Filter lines that lay the box over [from]; the result is [boxed].
 * faces: [{ idx, at, len }] (inputs with the reactor's picture, and when they show).
 * inputs: ffmpeg's input list, the pictures are added to it. next: the first free input number.
 */
function filters({ b, g, pics, faces, from, cw, ch, look, blur, len, inputs, next, fps }) {
  const parts = [];
  let last = from, n = 0, idx = next;
  const on = (f) => `between(t,${f3(f.at)},${f3(f.at + f.len)})`;
  const any = faces.map(on).join('+');
  const lay = (label, x, y, when) => {
    parts.push(`[${last}][${label}]overlay=x=${x}:y=${y}:enable='${when}'[bx${n}]`);
    last = `bx${n++}`;
  };
  const picture = (file) => { inputs.push('-i', file); return idx++; };
  const colour = 'scale=out_color_matrix=bt709:out_range=tv,format=yuva420p';
  const grade = look ? `${look},` : '';
  const soft = (side) => (blur > 0.001 ? `,gblur=sigma=${f3(Math.max(0.5, blur * 0.04 * side))}:steps=3` : '');
  const fill = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
  const cut = (src, label) => {
    inputs.push('-loop', '1', '-framerate', String(fps), '-t', f3(len), '-i', pics.mask);
    parts.push(`[${idx++}:v]format=gray[mk${label}]`, `[${src}][mk${label}]alphamerge[${label}]`);
  };

  if (b.swapped) {
    // You fill the frame; the video goes in the box.
    parts.push(`[${last}]split[whole][small]`);
    last = 'whole';
    faces.forEach((f, k) => {
      const when = `setpts=PTS-STARTPTS+${f3(f.at)}/TB`;
      if (cw > ch) {
        // A tall selfie on a wide video: all of you, over a soft copy (like the CTA clip).
        parts.push(`[${f.idx}:v]${grade}split[fa${k}][fb${k}]`,
          `[fa${k}]${fill(cw, ch)},gblur=sigma=40,eq=brightness=-0.08[fc${k}]`,
          `[fb${k}]scale=${cw}:${ch}:force_original_aspect_ratio=decrease,setsar=1[fd${k}]`,
          `[fc${k}][fd${k}]overlay=(W-w)/2:(H-h)/2${soft(Math.min(cw, ch))},${when}[full${k}]`);
      } else {
        parts.push(`[${f.idx}:v]${grade}${fill(cw, ch)}${soft(Math.min(cw, ch))},${when}[full${k}]`);
      }
      lay(`full${k}`, 0, 0, on(f));
    });
  }
  if (pics.shadow) {
    parts.push(`[${picture(pics.shadow)}:v]${colour}[shade]`);
    lay('shade', g.x - pics.pad, g.y - pics.pad + pics.drop, any);
  }
  if (pics.border) {
    parts.push(`[${picture(pics.border)}:v]${colour}[edge]`);
    lay('edge', g.x, g.y, any);
  }
  if (b.swapped) {
    parts.push(`[small]${fill(g.iw, g.ih)}[smallfit]`);
    cut('smallfit', 'inbox');
    lay('inbox', g.x + g.line, g.y + g.line, any);
  } else {
    faces.forEach((f, k) => {
      // Blur Me is sized to the box, after shrinking (see watchPiece).
      parts.push(`[${f.idx}:v]${grade}${fill(g.iw, g.ih)}${soft(g.w)},setpts=PTS-STARTPTS[fit${k}]`);
      cut(`fit${k}`, `cutout${k}`);
      parts.push(`[cutout${k}]setpts=PTS+${f3(f.at)}/TB[me${k}]`);
      lay(`me${k}`, g.x + g.line, g.y + g.line, on(f));
    });
  }
  parts.push(`[${last}]null[boxed]`);
  return { parts, next: idx };
}

module.exports = { clean, geometry, art, filters };
