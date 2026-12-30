/**
 * Real render progress (30 Dec 2026): counts the pictures every ffmpeg has made.
 *
 * A meter holds units of work (one talk to clean, one part to build …), each with
 * a cost: roughly the seconds it takes. While a unit's work runs inside part(),
 * every ffmpeg started there that says how many pictures it makes (run's `pic`)
 * moves the bar. Nothing is guessed from the clock, and the bar never goes back.
 */
const { AsyncLocalStorage } = require('async_hooks');

const here = new AsyncLocalStorage();

/** onMove(fraction 0…1, seconds left or null) */
function meter(onMove, now = Date.now) {
  const units = new Map();
  const t0 = now();
  let top = 0, left = null;

  const move = () => {
    let done = 0, all = 0;
    for (const u of units.values()) {
      all += u.cost;
      done += u.cost * Math.min(1, u.work.reduce((t, w) => t + w.share * w.f, 0));
    }
    const f = all > 0 ? Math.min(1, done / all) : 0;
    top = Math.max(top, f);
    const spent = (now() - t0) / 1000;
    if (spent > 10 && f > 0.07) {
      const guess = (spent * (1 - f)) / f;
      left = left === null ? guess : left * 0.8 + guess * 0.2;
    }
    onMove(top, left);
  };

  return {
    /** Adds a unit, or corrects its cost once the real length is known. */
    cost(key, seconds) {
      const u = units.get(key) || { work: [] };
      u.cost = Math.max(0, Number(seconds) || 0);
      units.set(key, u);
    },
    /** Runs fn as `share` (0…1) of a unit; that share is complete when fn ends. */
    async part(key, share, fn) {
      const u = units.get(key);
      if (!u) return fn();
      const w = { share, f: 0, runs: [], move };
      u.work.push(w);
      const r = await here.run(w, fn);
      w.f = 1;
      move();
      return r;
    },
  };
}

/** For ffmpeg: { args, read } when it runs inside a part and knows its pictures, else null. pic = { frames, of }. */
function watch(pic) {
  const w = here.getStore();
  if (!w || !pic || !(pic.frames > 0) || !(pic.of > 0)) return null;
  const mine = { frames: pic.frames, of: pic.of, made: 0 };
  w.runs.push(mine);
  let text = '';
  return {
    args: ['-nostats', '-stats_period', '0.5', '-progress', 'pipe:1'],
    read(d) {
      text = (text + d).slice(-2000);
      const all = [...text.matchAll(/^frame=\s*(\d+)\s*\n/gm)];
      if (!all.length) return;
      mine.made = Math.min(mine.frames, Number(all[all.length - 1][1]));
      // 0.99: the last bit belongs to finishing the file.
      w.f = Math.max(w.f, Math.min(0.99, w.runs.reduce((t, r) => t + r.made / r.of, 0)));
      w.move();
    },
  };
}

/** Chunks failed and the work starts over: forget what they made (the bar waits, it doesn't go back). */
function startOver() {
  const w = here.getStore();
  if (w) w.runs.length = 0;
}

module.exports = { meter, watch, startOver };
