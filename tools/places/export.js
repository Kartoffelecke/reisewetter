// Export GeoNames places (population >= 1000, via the all-the-cities npm package) as gzipped TSV:
// name \t country code \t lat \t lon \t population, sorted by population (largest first).
const cities = require(process.argv[2]);
const zlib = require('zlib'), fs = require('fs'), crypto = require('crypto');
const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']); // city sections, historical, abandoned, destroyed
const rows = cities
  .filter((c) => !SKIP.has(c.featureCode) && c.name && c.population > 0)
  .sort((a, b) => b.population - a.population)
  .map((c) => [c.name.replace(/[\t\n]/g, ' '), c.country, c.loc.coordinates[1].toFixed(3), c.loc.coordinates[0].toFixed(3), c.population].join('\t'));
const gz = zlib.gzipSync(Buffer.from(rows.join('\n') + '\n'), { level: 9 });
fs.writeFileSync(process.argv[3], gz);
console.log(JSON.stringify({ count: rows.length, bytes: gz.length, sha256: crypto.createHash('sha256').update(gz).digest('hex') }));
