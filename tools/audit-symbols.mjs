import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export function parseNm(text,group) {
 const symbols=[];
 for(const line of text.split(/\r?\n/)) {
   if(!line.trim() || /no symbols$/.test(line)) continue;
   // GNU nm -A -S --defined-only, e.g. lib.a:unit.o:00000000 00000014 B teamplay.
   const match=/^(.*?):([0-9a-fA-F]+)(?:\s+([0-9a-fA-F]+))?\s+([A-Za-z?])\s+(.+)$/.exec(line.trim());
   if(!match) throw new Error(`Unrecognized nm line in ${group}: ${line}`);
   const [,source,address,size,type,name]=match;
   if(!/^[ABCDGRST]$/.test(type)) continue; // local/weak/unique definitions are outside this strong-symbol gate.
   symbols.push({group,source,address,size:size===undefined?null:Number.parseInt(size,16),type,name});
 }
 return symbols;
}
export function findCollisions(groups) {
 const symbols=new Map();
 for(const s of groups.flat()) {const list=symbols.get(s.name)??[];list.push(s);symbols.set(s.name,list);}
 return [...symbols].filter(([,list])=>list.length>1).map(([name,definitions])=>({name,sizeMismatch:new Set(definitions.map(s=>s.size).filter(s=>s!==null)).size>1,definitions})).sort((a,b)=>a.name.localeCompare(b.name));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 try {
  const input=process.argv.slice(2);
  if(input.length<2) throw new Error('Usage: node tools/audit-symbols.mjs engine=engine.nm client=client.nm [server=server.nm ...]');
  const groups=input.map(arg=>{const at=arg.indexOf('=');if(at<1) throw new Error('Each argument must be group=file');return parseNm(fs.readFileSync(arg.slice(at+1),'utf8'),arg.slice(0,at));});
  if(groups.some(g=>!g.length)) throw new Error('Each input must contain strong defined symbols; empty input cannot pass the gate');
  const collisions=findCollisions(groups);console.log(JSON.stringify({scope:'conservative strong-symbol collision gate; not an ABI proof',collisions},null,2));
  if(collisions.length) process.exitCode=2;
 } catch(e) {console.error(e.message);process.exitCode=1;}
}
