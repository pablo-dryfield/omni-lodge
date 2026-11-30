const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const uiRoot = path.resolve(__dirname, '..');
const packageInfo = require('../package.json');

function getBookingOcrAssetPath() {
  const versions = [packageInfo.dependencies['tesseract.js-core'], packageInfo.devDependencies['@tesseract.js-data/eng']];
  if (!versions.every(version => /^\d+\.\d+\.\d+$/.test(version))) throw new Error('OCR assets require exact pinned package versions');
  return `/booking-ocr/core-${versions[0]}-eng-${versions[1]}`;
}

function prepareBookingOcrAssets() {
  const publicRoot = path.join(uiRoot, 'public');
  const outputRoot = path.resolve(publicRoot, '.' + getBookingOcrAssetPath());
  const expectedParent = path.join(publicRoot, 'booking-ocr');
  if (path.dirname(outputRoot) !== expectedParent || fs.lstatSync(publicRoot).isSymbolicLink()) throw new Error('Unsafe OCR asset output');
  fs.mkdirSync(expectedParent, { recursive: true });
  if (fs.lstatSync(expectedParent).isSymbolicLink()) throw new Error('OCR asset directory cannot be a link');
  for (const entry of fs.readdirSync(expectedParent, { withFileTypes: true })) {
    const oldRoot = path.resolve(expectedParent, entry.name);
    if (oldRoot === outputRoot || !entry.isDirectory() || entry.isSymbolicLink()) continue;
    const manifestPath = path.join(oldRoot, 'assets.json');
    if (!fs.existsSync(manifestPath)) throw new Error('Unmanaged directory in generated OCR assets');
    const oldManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (path.dirname(oldRoot) !== expectedParent || path.dirname(fs.realpathSync(oldRoot)) !== fs.realpathSync(expectedParent)
      || oldManifest.path !== `/booking-ocr/${entry.name}`) throw new Error('Unsafe old OCR asset path');
    fs.rmSync(oldRoot, { recursive: true });
  }
  if (fs.existsSync(outputRoot) && fs.lstatSync(outputRoot).isSymbolicLink()) throw new Error('OCR output cannot be a link');
  fs.mkdirSync(outputRoot, { recursive: true });
  const priorManifestPath = path.join(outputRoot, 'assets.json');
  const priorManifest = fs.existsSync(priorManifestPath) ? JSON.parse(fs.readFileSync(priorManifestPath, 'utf8')) : null;
  const manifest = { path: getBookingOcrAssetPath(), files: [], packages: [] };
  const write = (name, bytes) => {
    fs.writeFileSync(path.join(outputRoot, name), bytes);
    manifest.files.push({ name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  };
  const packages = [
    ['tesseract.js-core', packageInfo.dependencies['tesseract.js-core']],
    ['@tesseract.js-data/eng', packageInfo.devDependencies['@tesseract.js-data/eng']],
  ];
  for (const [name, version] of packages) {
    const root = path.join(uiRoot, 'node_modules', name);
    const info = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (info.version !== version) throw new Error(`Unexpected installed OCR package version: ${name}`);
    manifest.packages.push({ name, version, license: info.license });
    const license = fs.readdirSync(root).find(file => /^license(?:\.(?:md|txt))?$/i.test(file));
    if (license) write(`LICENSE-${name.replace(/[^a-z0-9]/gi, '-')}.txt`, fs.readFileSync(path.join(root, license)));
  }
  const coreRoot = path.join(uiRoot, 'node_modules/tesseract.js-core');
  // Ship only the three LSTM builds used by this reader. The small JS loader
  // fetches its matching WASM locally, avoiding redundant embedded binaries.
  for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
    for (const extension of ['js', 'wasm']) {
      const file = `tesseract-core-${variant}.${extension}`;
      write(file, fs.readFileSync(path.join(coreRoot, file)));
    }
  }
  write('eng.traineddata', zlib.gunzipSync(fs.readFileSync(path.join(uiRoot, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'))));
  if (priorManifest?.path === manifest.path && Array.isArray(priorManifest.files)) {
    for (const previous of priorManifest.files) {
      if (manifest.files.some(file => file.name === previous.name)) continue;
      if (typeof previous.name !== 'string' || path.basename(previous.name) !== previous.name) throw new Error('Unsafe previous OCR asset name');
      const previousPath = path.resolve(outputRoot, previous.name);
      if (path.dirname(previousPath) !== outputRoot) throw new Error('Unsafe previous OCR asset path');
      if (fs.existsSync(previousPath)) {
        if (!fs.lstatSync(previousPath).isFile() || fs.lstatSync(previousPath).isSymbolicLink()) throw new Error('Unsafe previous OCR asset');
        fs.unlinkSync(previousPath);
      }
    }
  }
  fs.writeFileSync(path.join(outputRoot, 'assets.json'), JSON.stringify(manifest, null, 2));
  console.log(`Prepared local booking OCR assets: ${manifest.path} (${manifest.files.length} files)`);
  return manifest;
}

if (require.main === module) prepareBookingOcrAssets();
module.exports = { getBookingOcrAssetPath, prepareBookingOcrAssets };
