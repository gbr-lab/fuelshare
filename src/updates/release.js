// Logica pura degli aggiornamenti: quale release di GitHub installare. Nessuna dipendenza nativa, così si può testare con Node.
export const REPO = 'gbr-lab/fuelshare';

const parse = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
};

export function isNewer(candidate, installed) {
  const a = parse(candidate), b = parse(installed);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Restituisce { version, url, size } se la release è stabile, più recente e con un APK del nostro repository; altrimenti null
export function pickUpdate(release, installed) {
  if (!release || release.draft || release.prerelease || !isNewer(release.tag_name, installed)) return null;
  const version = parse(release.tag_name).join('.');
  const asset = (release.assets || []).find((a) => a.name === `fuelshare-${version}.apk` && a.state === 'uploaded');
  if (!asset || !(asset.size > 0)) return null;
  if (!String(asset.browser_download_url).startsWith(`https://github.com/${REPO}/releases/download/`)) return null;
  return { version, url: asset.browser_download_url, size: asset.size };
}
