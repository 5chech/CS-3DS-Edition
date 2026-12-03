import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseNav} from './asset-audit.mjs';
export function lanMaps() {
 return fs.readdirSync('Half-Life/cstrike/maps').filter(n=>/^[a-z0-9_]+\.bsp$/.test(n)).sort().map(n=>{
  const name=n.slice(0,-4), bsp=fs.readFileSync(path.join('Half-Life/cstrike/maps',n));
  const navPath=path.join('Half-Life/czero/maps',name+'.nav');
  let nav=false; if(fs.existsSync(navPath)) { try {nav=parseNav(fs.readFileSync(navPath),bsp.length).bspSizeMatches===true;} catch {} }
  return {name,nav,navSha256:nav ? createHash('sha256').update(fs.readFileSync(navPath)).digest('hex') : null,sha256:createHash('sha256').update(bsp).digest('hex')};
 });
}
