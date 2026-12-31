// Tamio channel health check — run by GitHub Actions (daily) or locally: node scripts/check-channels.mjs
// Fetches the same public playlists the site uses, resolves each wanted channel,
// tests every stream URL (manifest must be valid HLS), and prints a report.
// Exit code 1 if any channel has zero working sources, so CI can open an issue.
const SOURCES = [
  "https://raw.githubusercontent.com/shayanline/iptv-iran/main/playlists/iran-compat.m3u",
  "https://raw.githubusercontent.com/Momo1530/iptv-iran/main/playlists/momo-verified.m3u",
  "https://iptv-org.github.io/iptv/languages/fas.m3u",
  "https://iptv-org.github.io/iptv/countries/ir.m3u",
  "https://iman-py.github.io/open-tv-atlas/playlists/fas/all.m3u",
  "https://raw.githubusercontent.com/shayanline/iptv-iran/main/playlists/iran-all-streams.m3u",
];
// Keep in sync with WANT in index.html (name + match pattern).
const WANT = [
  ["Iran International", /Iran International/i], ["BBC Persian", /BBC (News )?Persian/i],
  ["VOA Persian", /VOA.*Persian|VoA TV Persian|Voice of America/i],
  ["Euronews Persian", /Euronews.*Persian/i], ["Radio Farda", /Radio Farda/i],
  ["IranWire", /IranWire/i], ["Simaye Azadi", /Simaye Azadi/i], ["Dej TV", /^Dej TV/i],
  ["MBC Persia", /MBC Persia/i], ["GEM TV", /^GEM( TV| Entertainment)/i],
  ["Manoto", /Manoto/i], ["Tapesh", /Tapesh TV|PBC Tapesh/i], ["Tapesh 2", /^Tapesh 2/i],
  ["Channel One", /Channel One|Channel Yek/i], ["Pars TV", /^Pars TV/i],
  ["Omid-e Iran", /Omid.?e Iran/i], ["Kanal Jadid", /Kanal Jadid/i],
  ["AVA Family", /AVA Family/i], ["AVA Series", /AVA Series/i], ["4U TV", /4U TV/i],
  ["Bravo Farsi", /Bravo Farsi/i], ["PMC", /^PMC( \|| \(1080)/i],
  ["PMC Royale", /PMC Royale/i], ["Radio Javan", /Radio Javan|RJTV/i],
  ["Navahang", /Navahang/i], ["AVA Music", /AVA Music/i],
  ...["Family","Cinema","Iranian","Series","Plus","Comedy","Reality","Music","Nostalgia",
      "Folk","Rap","Junior","Teen","Docs","Travel","Medical","Podcast","Korea","Turkiye",
      "Latino","China","Fight","SetMix","Vibe","Voyage"]
      .map(n => ["Persiana " + n, new RegExp("Persiana " + n + "\\b", "i")]),
  ["IRIB 1", /^IRIB (TV)?1\b/i], ["IRIB 2", /^IRIB (TV)?2\b/i], ["IRIB 3", /^IRIB (TV)?3\b/i],
  ["IRIB 4", /^IRIB (TV)?4\b/i], ["Varzesh", /Varzesh/i], ["Nasim", /^(IRIB )?Nasim/i],
  ["Tamasha", /^(IRIB )?Tamasha/i], ["Namayesh", /Namayesh/i], ["Ofogh", /Ofogh/i],
  ["Pooya", /^(IRIB )?Pooya( TV| &| \()/i], ["Mostanad", /Mostanad/i],
  ["Quran TV", /Quran( TV)?( \|| \()/i], ["Tehran TV", /(Tehran TV|IRIB TV5)/i],
  ["IRINN", /^IRINN( \|| \()/i], ["Press TV", /^Press TV( \|| \()/i],
  ["iFilm", /^iFilm( Persian| \||$)/i], ["iFilm 2", /^iFilm 2/i],
];
const EXTRA = {
  "Tapesh 2": ["https://iptv.tapesh.tv/tapeshiran/playlist.m3u8"],
  "Persiana Reality": ["https://realhls.persiana.live/hls/stream.m3u8"],
  "Persiana Teen": ["https://teenhls.persiana.live/hls/stream.m3u8"],
  "Tapesh": ["https://hls.tapeshtv.live/hls/stream.m3u8"],
  "MBC Persia": ["https://hls.mbcpersia.live/hls/stream.m3u8"],
  "Dej TV": ["https://rdejhls.wns.live/hls/stream.m3u8"],
  "Press TV": ["https://live.presstv.co.uk/hls/presstv.m3u8"],
};
async function get(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0", Origin: "https://tamiotv.com" } });
    return { status: r.status, cors: r.headers.get("access-control-allow-origin"), text: await r.text() };
  } finally { clearTimeout(t); }
}
const found = new Map();
for (const src of SOURCES) {
  try {
    const { status, text } = await get(src, 20000);
    if (status !== 200) { console.log(`SOURCE FAIL ${status} ${src}`); continue; }
    let name = "";
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (line.startsWith("#EXTINF")) name = line.slice(line.lastIndexOf(",") + 1).trim();
      else if (name && line.startsWith("https://") && !/\.(mpd|mp4)(\?|$)/i.test(line)) {
        const w = WANT.find(x => x[1].test(name));
        if (w) {
          if (!found.has(w[0])) found.set(w[0], []);
          if (!found.get(w[0]).includes(line)) found.get(w[0]).push(line);
        }
        name = "";
      } else if (line && !line.startsWith("#")) name = "";
    }
  } catch (e) { console.log(`SOURCE FAIL ${e.message} ${src}`); }
}
for (const [n, urls] of Object.entries(EXTRA)) {
  const cur = found.get(n) || [];
  found.set(n, [...urls, ...cur.filter(u => !urls.includes(u))]);
}
let dead = 0, tvOnly = 0, okCount = 0;
for (const [name] of WANT) {
  const urls = (found.get(name) || []).slice(0, 10);
  if (!urls.length) { console.log(`ABSENT  ${name}`); continue; }
  const results = await Promise.all(urls.map(async u => {
    try {
      const r = await get(u);
      return { u, ok: r.status === 200 && r.text.includes("#EXTM3U"), cors: r.cors === "*" || r.cors === "https://tamiotv.com" };
    } catch { return { u, ok: false, cors: false }; }
  }));
  const working = results.filter(r => r.ok);
  if (!working.length) { dead++; console.log(`DEAD    ${name} (${urls.length} urls)`); }
  else if (!working.some(r => r.cors)) { tvOnly++; console.log(`TV-ONLY ${name} (${working.length}/${urls.length} working, no CORS)`); }
  else { okCount++; console.log(`OK      ${name} (${working.length}/${urls.length} working)`); }
}
console.log(`\nSUMMARY ok=${okCount} tv-only=${tvOnly} dead=${dead}`);
process.exit(dead > 0 ? 1 : 0);
