// Checks that the app version is the same in all four places, and that sw.js stores the same
// Leaflet and Plotly files that index.html loads. Needs only Node: node tools/checks/versions.js
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const errors = [];

const places = [
  ['index.html, app-version meta tag', html, /<meta name="app-version" content="([^"]*)"/],
  ['index.html, style.css?v=', html, /href="style\.css\?v=([^"]*)"/],
  ['index.html, app.js?v=', html, /src="app\.js\?v=([^"]*)"/],
  ['sw.js, VERSION', sw, /^const VERSION = '([^']*)'/m],
].map(([where, text, re]) => [where, (text.match(re) || [])[1]]);

for (const [where, version] of places) {
  console.log(`${(version || 'not found').padEnd(10)} ${where}`);
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) errors.push(`${where}: no version like 1.2.3 found`);
}
if (new Set(places.map((p) => p[1])).size > 1) errors.push('The four versions differ. Set them all to the new version.');

const libs = html.match(/https:\/\/(?:unpkg\.com|cdn\.plot\.ly)\/[^"]+/g) || [];
if (libs.length < 3) errors.push('index.html: expected the Leaflet script and styles and the Plotly script');
for (const url of libs) {
  if (!sw.includes(`'${url}'`)) errors.push(`${url} is loaded by index.html but missing from LIB_FILES in sw.js`);
}

for (const e of errors) console.error(process.env.GITHUB_ACTIONS ? `::error::${e}` : `ERROR: ${e}`);
if (errors.length) process.exit(1);
console.log('Versions match.');
