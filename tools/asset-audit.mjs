import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const LUMPS = ['entities','planes','textures','vertices','visibility','nodes','texinfo','faces','lighting','clipnodes','leaves','marksurfaces','edges','surfedges','models'];
const RECORD_BYTES = { planes:20, vertices:12, nodes:24, texinfo:40, faces:20, clipnodes:8, leaves:28, marksurfaces:2, edges:4, surfedges:4, models:64 };
const strz = b => b.toString('latin1').split('\0', 1)[0];
const sha256 = b => createHash('sha256').update(b).digest('hex');
function range(offset, length, size, context, minimum = 0) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < minimum || length < 0 || offset > size || length > size - offset) {
    throw new Error(`${context}: invalid range ${offset}+${length} in ${size} bytes`);
  }
}
export function parseBsp(b) {
  if (b.length < 124) throw new Error('BSP header truncated');
  const version = b.readInt32LE(0);
  if (version !== 30) throw new Error(`Unsupported BSP version ${version}; only GoldSrc BSP30 is audited`);
  const lumps = Object.fromEntries(LUMPS.map((name, i) => {
    const offset = b.readInt32LE(4+i*8), bytes = b.readInt32LE(8+i*8);
    range(offset, bytes, b.length, `BSP ${name}`, bytes ? 124 : 0);
    if (RECORD_BYTES[name] && bytes % RECORD_BYTES[name]) throw new Error(`BSP ${name}: partial record`);
    return [name, {offset, bytes, ...(RECORD_BYTES[name] ? {count:bytes/RECORD_BYTES[name]} : {})}];
  }));
  const occupied = Object.entries(lumps).filter(([,l]) => l.bytes).sort((a,c) => a[1].offset-c[1].offset);
  for (let i=1;i<occupied.length;i++) {
    if (occupied[i][1].offset < occupied[i-1][1].offset + occupied[i-1][1].bytes) throw new Error(`BSP overlapping lumps: ${occupied[i-1][0]} and ${occupied[i][0]}`);
  }
  const ent = b.subarray(lumps.entities.offset, lumps.entities.offset+lumps.entities.bytes).toString('latin1');
  // Only worldspawn metadata and classname totals are reported. This is not an entity-script validator.
  const world = /\{[^{}]*"classname"\s*"worldspawn"[^{}]*\}/s.exec(ent)?.[0] ?? '';
  const wadString = /"wad"\s*"([^"\r\n]*)"/i.exec(world)?.[1] ?? '';
  const wads = [...new Set(wadString.split(';').map(s => s.trim().replaceAll('\\','/').split('/').pop()?.toLowerCase()).filter(Boolean))];
  const classes = {};
  for (const [,name] of ent.matchAll(/"classname"\s*"([^"\r\n]+)"/g)) classes[name] = (classes[name] ?? 0) + 1;
  const textureLump = lumps.textures;
  const textures = [];
  if (textureLump.bytes) {
    const data = b.subarray(textureLump.offset, textureLump.offset+textureLump.bytes);
    if (data.length < 4) throw new Error('BSP texture count truncated');
    const count = data.readInt32LE(0);
    range(4, count*4, data.length, 'BSP texture directory');
    for (let i=0;i<count;i++) {
      const offset = data.readInt32LE(4+i*4);
      if (offset === -1) { textures.push({missingSlot:true}); continue; }
      range(offset, 40, data.length, 'BSP miptex', 4+count*4);
      const width = data.readUInt32LE(offset+16), height = data.readUInt32LE(offset+20);
      if (!width || !height || width % 16 || height % 16) throw new Error('BSP miptex: invalid dimensions');
      const mipOffsets = [0,1,2,3].map(n => data.readUInt32LE(offset+24+n*4));
      const external = mipOffsets.every(n => n === 0);
      if (!external) for (let n=0;n<4;n++) range(mipOffsets[n], Math.max(1,width>>n)*Math.max(1,height>>n), data.length-offset, 'BSP mip pixels', 40);
      textures.push({name:strz(data.subarray(offset,offset+16)),width,height,external});
    }
  }
  return {version,bytes:b.length,sha256:sha256(b),lumps,classes,wads,textures,externalTextureCount:textures.filter(t=>t.external).length};
}
export function parseNav(b, bspBytes) {
  if (b.length < 8) throw new Error('NAV header truncated');
  if (b.readUInt32LE(0) !== 0xfeedface) throw new Error('NAV magic mismatch');
  const version = b.readUInt32LE(4);
  // The pinned ReGameLite LoadNavigationMap accepts versions <=5; do not interpret newer formats as this layout.
  if (version < 1 || version > 5) throw new Error(`NAV version ${version} is outside the pinned ReGameLite 1..5 audit range`);
  let savedBspBytes = null;
  if (version >= 4) {
    if (b.length < 12) throw new Error('NAV BSP size truncated');
    savedBspBytes = b.readUInt32LE(8);
  }
  return {version,bytes:b.length,savedBspBytes,bspSizeMatches:savedBspBytes === null || bspBytes === undefined ? null : savedBspBytes === bspBytes,scope:'header only; area graph not validated'};
}
export function parseWad(b) {
  if (b.length < 12) throw new Error('WAD header truncated');
  const magic = b.toString('ascii',0,4);
  if (!['WAD2','WAD3'].includes(magic)) throw new Error(`Unsupported WAD magic ${magic}`);
  const count = b.readInt32LE(4), offset = b.readInt32LE(8);
  range(offset,count*32,b.length,'WAD directory',12);
  const entries = [];
  for (let i=0;i<count;i++) {
    const p = offset+i*32;
    const dataOffset=b.readInt32LE(p), diskBytes=b.readInt32LE(p+4), unpackedBytes=b.readInt32LE(p+8);
    range(dataOffset,diskBytes,b.length,'WAD entry',12);
    if (unpackedBytes < 0) throw new Error('WAD negative unpacked length');
    entries.push({name:strz(b.subarray(p+16,p+32)).toLowerCase(),type:b[p+12],compression:b[p+13],diskBytes,unpackedBytes});
  }
  return {magic,entries};
}
function walk(dir, prefix='') {
  const result=[];
  for (const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    const full=path.join(dir,e.name), rel=prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isSymbolicLink() || fs.lstatSync(full).isSymbolicLink()) throw new Error(`Refusing linked game content: ${rel}`);
    if (e.isDirectory()) result.push(...walk(full,rel));
    else if (e.isFile()) { const s=fs.statSync(full); result.push({path:rel,bytes:s.size}); }
  }
  return result;
}
export function auditGame(root) {
  root=fs.realpathSync(root);
  const all=walk(root), findings=[], games=[];
  const knownGames=['valve','cstrike','czero','czeror'];
  const indexed=new Map();
  for (const f of all) {
    const key=f.path.toLowerCase();
    if (indexed.has(key)) findings.push({severity:'error',path:f.path,message:'Case-folded path collision; SD/engine lookups may differ'});
    indexed.set(key,f);
  }
  const resolve=(game,rel) => {
    const chain=game==='czero'?['czero','cstrike','valve']:game==='cstrike'?['cstrike','valve']:[game,'valve'];
    for (const d of [...new Set(chain)]) { const item=indexed.get(`${d}/${rel}`.toLowerCase()); if(item) return item; }
    return null;
  };
  const read=f=>fs.readFileSync(path.join(root,...f.path.split('/')));
  const wadCache=new Map();
  for (const game of knownGames) {
    const files=all.filter(f=>f.path.toLowerCase().startsWith(`${game}/`));
    if (!files.length) continue;
    const maps=[];
    const liblist=resolve(game,'liblist.gam');
    const fallback=liblist ? /fallback_dir\s+"([^"\r\n]+)"/i.exec(read(liblist).toString('latin1'))?.[1] ?? null : null;
    for (const f of files.filter(f=>/^maps\/[^/]+\.bsp$/i.test(f.path.slice(game.length+1)))) {
      let map={path:f.path};
      try {
        map={...map,...parseBsp(read(f))};
        const nav=resolve(game,`maps/${path.posix.basename(f.path).replace(/\.bsp$/i,'')}.nav`);
        if(nav) {
          try { map.nav={path:nav.path,...parseNav(read(nav),f.bytes)}; if(map.nav.bspSizeMatches===false) findings.push({severity:'warning',path:nav.path,message:'NAV saved BSP size differs; do not assume navigation matches this map'}); }
          catch(e) { map.nav={path:nav.path,error:e.message}; findings.push({severity:'error',path:nav.path,message:e.message}); }
        } else map.nav=null;
        const wadNames=new Set();
        map.wadResolution=map.wads.map(name=>{
          const wf=resolve(game,name);
          if(!wf) return {name,path:null};
          if(!wadCache.has(wf.path)) {
            try { wadCache.set(wf.path,parseWad(read(wf))); }
            catch(e) { wadCache.set(wf.path,{error:e.message}); findings.push({severity:'error',path:wf.path,message:e.message}); }
          }
          const wad=wadCache.get(wf.path);
          for(const entry of wad.entries??[]) if(entry.type===0x43 && entry.compression===0) wadNames.add(entry.name);
          return {name,path:wf.path,...(wad.error ? {error:wad.error} : {})};
        });
        map.unresolvedExternalTextures=map.textures.filter(t=>t.external&&!wadNames.has(t.name.toLowerCase())).map(t=>t.name);
        if(map.unresolvedExternalTextures.length) findings.push({severity:'warning',path:f.path,message:`${map.unresolvedExternalTextures.length} external textures not resolved in listed loose WADs; PAK content and engine fallback WAD loading are not inspected`});
      } catch(e) { map.error=e.message; findings.push({severity:'error',path:f.path,message:e.message}); }
      maps.push(map);
    }
    const evidence=Object.fromEntries(['liblist.gam','BotProfile.db','BotChatter.db'].map(name=>{ const f=resolve(game,name); return [name,f?{path:f.path,bytes:f.bytes,sha256:sha256(read(f))}:null]; }));
    games.push({name:game,fileCount:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),fallbackDeclared:fallback,evidence,botRadioFiles:files.filter(f=>f.path.toLowerCase().startsWith(`${game}/sound/radio/bot/`)).length,navFiles:files.filter(f=>f.path.toLowerCase().endsWith('.nav')).length,maps});
  }
  const cz=games.find(g=>g.name==='czero'), cs=games.find(g=>g.name==='cstrike');
  if(cz&&cs) {
    const own=new Set(cz.maps.map(m=>path.posix.basename(m.path).toLowerCase()));
    cz.inheritedCounterStrikeMaps=cs.maps.filter(m=>!own.has(path.posix.basename(m.path).toLowerCase())).map(m=>{
      const nav=resolve('czero', 'maps/'+path.posix.basename(m.path).replace(/\.bsp$/i,'')+'.nav');
      let navInfo=null;
      if(nav) {
        try {navInfo={path:nav.path,...parseNav(read(nav),m.bytes)};if(navInfo.bspSizeMatches===false)findings.push({severity:'warning',path:nav.path,message:'NAV BSP size differs from the inherited Counter-Strike map'});}
        catch(e){navInfo={path:nav.path,error:e.message};findings.push({severity:'error',path:nav.path,message:e.message});}
      }
      return {path:m.path,bytes:m.bytes,faces:m.lumps?.faces.count??null,nav:navInfo};
    });
  }
  if(!games.some(g=>g.name==='valve')) findings.push({severity:'error',path:'valve',message:'Base game directory missing'});
  if(!games.some(g=>g.name==='czero')) findings.push({severity:'error',path:'czero',message:'Condition Zero directory missing'});
  const pakFiles=all.filter(f=>f.path.toLowerCase().endsWith('.pak'));
  if(pakFiles.length) findings.push({severity:'warning',path:'*.pak',message:'PAK archives detected but not inspected; loose-file dependency results are incomplete'});
  return {schema:1,scope:'Read-only loose-file audit; structural checks do not establish engine compatibility, memory use or FPS',generatedAt:new Date().toISOString(),fileCount:all.length,bytes:all.reduce((n,f)=>n+f.bytes,0),pakFiles,games,findings};
}
export function renderSummary(r) {
  const lines=['# Local game asset audit','',r.scope,'',`Files: ${r.fileCount}; size: ${(r.bytes/1024/1024).toFixed(1)} MiB.`,'','| Directory | Files | MiB | BSP maps | NAV files | Bot radio files |','|---|---:|---:|---:|---:|---:|'];
  for(const g of r.games) lines.push(`| ${g.name} | ${g.fileCount} | ${(g.bytes/1024/1024).toFixed(1)} | ${g.maps.length} | ${g.navFiles} | ${g.botRadioFiles} |`);
  lines.push('','Map sizes and geometry are workload hints, not measured memory or speed.','', '| Map | MiB | Faces | Entities | NAV header |','|---|---:|---:|---:|---|');
  for(const g of r.games.filter(g=>g.name!=='valve')) for(const m of [...g.maps].sort((a,b)=>(a.lumps?.faces.count??Infinity)-(b.lumps?.faces.count??Infinity))) lines.push(`| ${m.path} | ${((m.bytes??0)/1024/1024).toFixed(2)} | ${m.lumps?.faces.count??'?'} | ${Object.values(m.classes??{}).reduce((n,v)=>n+v,0)} | ${m.nav?.error??(m.nav?`v${m.nav.version}, BSP size ${m.nav.bspSizeMatches===true?'matches':m.nav.bspSizeMatches===false?'DIFFERS':'unchecked'}`:'missing')} |`);
  const inherited=r.games.find(g=>g.name==='czero')?.inheritedCounterStrikeMaps??[];
  if(inherited.length) {
    lines.push('','## Counter-Strike maps inherited by Condition Zero','','Assumed loose-file search chain: czero -> cstrike -> valve, consistent with the supplied liblist fallback. Actual engine mounting remains untested.','','| Map | Faces | NAV header |','|---|---:|---|');
    for(const m of inherited) lines.push('| '+m.path+' | '+m.faces+' | '+(m.nav?.error??(m.nav?'v'+m.nav.version+', BSP size '+(m.nav.bspSizeMatches===true?'matches':m.nav.bspSizeMatches===false?'DIFFERS':'unchecked'):'missing'))+' |');
  }
  lines.push('','## Findings','');
  if(!r.findings.length) lines.push('No findings within the limited checks performed.');
  for(const f of r.findings) lines.push(`- ${f.severity}: ${f.path}: ${f.message}`);
  return lines.join('\n')+'\n';
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const [root='Half-Life', output='reports/local/assets.json', ...extra]=process.argv.slice(2);
    if(extra.length) throw new Error('Usage: node tools/asset-audit.mjs [game-root] [output.json]');
    if(!/\.json$/i.test(output)) throw new Error('Report output must have a .json extension');
    const gameRoot=fs.realpathSync(root), out=path.resolve(output);
    const rel=path.relative(gameRoot,out);
    if(rel===''||(!rel.startsWith(`..${path.sep}`)&&rel!=='..'&&!path.isAbsolute(rel))) throw new Error('Report output must be outside the source game tree');
    if(fs.existsSync(out)||fs.existsSync(out.replace(/\.json$/i,'')+'.md')) throw new Error('Output exists; choose a new report name to preserve prior evidence');
    // Verify existing output ancestors: do not allow a junction to redirect report writes into game data.
    let parent=path.dirname(out);
    while(!fs.existsSync(parent)) parent=path.dirname(parent);
    const parentRel=path.relative(gameRoot,fs.realpathSync(parent));
    if(parentRel===''||(!parentRel.startsWith(`..${path.sep}`)&&parentRel!=='..'&&!path.isAbsolute(parentRel))) throw new Error('Report directory resolves inside the source game tree');
    const report=auditGame(gameRoot);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    fs.writeFileSync(out.replace(/\.json$/i,'')+'.md',renderSummary(report),{flag:'wx'});
    console.log(`Audited ${report.fileCount} files, ${report.games.reduce((n,g)=>n+g.maps.length,0)} maps. ${report.findings.filter(f=>f.severity==='error').length} structural errors; ${report.findings.filter(f=>f.severity==='warning').length} warnings. Reports: ${out}`);
    if(report.findings.some(f=>f.severity==='error')) process.exitCode=2;
  } catch(e) { console.error(e.message); process.exitCode=1; }
}
