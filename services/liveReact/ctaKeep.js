// The CTA clip is remembered on the phone and used on every RANT for months, but
// RANT media is deleted after 25 days. So the first render that uses a CTA keeps
// its own copy here (main bucket, outside the live-react/<phone>/ folders the
// daily sweep cleans), and later renders use that copy.
// 22 Dec 2026: Mosh's saved CTA had been swept, and every render died at 94% (404).
const crypto = require('crypto');
const fs = require('fs-extra');
const r2Service = require('../r2Service');

const keepKey = (url) => `live-react/cta-keep/${crypto.createHash('sha256').update(url).digest('hex')}.mp4`;
const isGone = (e) => /^Download failed: (403|404|410)$/.test(String(e && e.message));

/** Puts the CTA clip in `file`. false = the clip no longer exists anywhere. Other problems throw. */
async function fetchCta(url, file) {
  const key = keepKey(url);
  let kept = null;
  try { kept = await r2Service.getFile(key); } catch (e) { console.warn('[cta-keep] could not read the kept copy:', e.message); }
  if (kept && kept.length) { await fs.writeFile(file, kept); return true; }
  try {
    await r2Service.downloadFile(url, file);
  } catch (e) {
    if (isGone(e)) return false;
    throw e;
  }
  try { await r2Service.uploadFile(file, key, 'video/mp4'); } catch (e) { console.warn('[cta-keep] could not keep a copy:', e.message); }
  return true;
}

module.exports = { fetchCta, keepKey };
