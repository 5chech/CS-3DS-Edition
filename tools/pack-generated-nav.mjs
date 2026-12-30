import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseNav } from './asset-audit.mjs';
import { verifyPak, writePak } from './game-data-pak.mjs';

const [bspDirectory, navDirectory, ...mapNames] = process.argv.slice(2);
if (!bspDirectory || !navDirectory) {
  throw Error('Usage: node tools/pack-generated-nav.mjs <BSP directory> <generated NAV directory> [map names for a test pack]');
}

const names = mapNames.length ? mapNames : fs.readdirSync(bspDirectory)
  .filter(name => /^[a-z0-9_]+\.bsp$/.test(name))
  .map(name => name.slice(0,-4));
if (!names.length || new Set(names).size !== names.length ||
    names.some(name => !/^[a-z0-9_]+$/.test(name))) {
  throw Error('Expected distinct, valid map names');
}

const files = [];
const maps = [];
for (const name of names.sort()) {
  const bsp = fs.readFileSync(path.join(bspDirectory,name+'.bsp'));
  const full = path.join(navDirectory,name+'.nav');
  if (!fs.statSync(full,{throwIfNoEntry:false})?.isFile()) {
    throw Error('Generated navigation is missing for '+name);
  }
  const nav = fs.readFileSync(full);
  const header = parseNav(nav,bsp.length);
  if (!header.bspSizeMatches) throw Error('Navigation and BSP sizes differ for '+name);
  files.push({relative:'maps/'+name+'.nav',full});
  maps.push({map:name,bspSha256:createHash('sha256').update(bsp).digest('hex'),navVersion:header.version});
}

fs.mkdirSync(path.resolve('build'),{recursive:true});
const stage = fs.mkdtempSync(path.resolve('build/generated-nav-'));
const pakPath = path.join(stage,'cs-generated-nav.pak');
const written = writePak(files,pakPath);
const verified = verifyPak(pakPath);
if (verified.length !== written.length || verified.some((entry,i) =>
    entry.name !== written[i].name || entry.bytes !== written[i].bytes)) {
  throw Error('Pack directory differs from the generated navigation list');
}
fs.writeFileSync(path.join(stage,'manifest.json'),JSON.stringify({
  scope:mapNames.length ? 'selected maps' : 'all maps in supplied BSP directory',
  packSha256:createHash('sha256').update(fs.readFileSync(pakPath)).digest('hex'),
  maps:maps.map((map,i) => ({...map,navSha256:written[i].sha256}))
},null,2)+'\n');
console.log(pakPath);

