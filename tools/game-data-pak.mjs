import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
export function collectAssets(root) {
 const denied=new Set(['cl_dlls','dlls','save','saves','downloaded','downloads','custom','addons','manual','media','screenshots','controller_configs']);
 const files=[];
 function walk(dir,prefix=''){
  for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const rel=prefix?prefix+'/'+e.name:e.name,full=path.join(dir,e.name);
   if(e.isSymbolicLink())throw new Error('Linked asset path: '+rel);
   if(e.isDirectory()){if(!denied.has(e.name.toLowerCase()))walk(full,rel);continue;}
   if(!e.isFile())continue;
   if(/\.(dll|exe|so|dylib|asi|sav|dem|log|hpk|dat|wad)$/i.test(rel))continue;
   if(/\.cfg$/i.test(rel)&&!['default.cfg','skill.cfg'].includes(rel.toLowerCase()))continue;
   if(['liblist.gam','valve.rc','steam.inf','steam_appid.txt'].includes(rel.toLowerCase()))continue;
   files.push({relative:rel,full});
  }
 }
 walk(root);return files;
}
export function writePak(files,destination) {
 if(files.length>65536)throw new Error('Too many files for engine PAK limit');
 const seen=new Set(), entries=[];
 const fd=fs.openSync(destination,'wx');let offset=12;
 try {
  fs.writeSync(fd,Buffer.alloc(12));
  for(const file of files){
   const name=file.relative.replaceAll('\\','/');
   if(!/^[\x20-\x7e]+$/.test(name)||Buffer.byteLength(name)>55||name.startsWith('/')||name.split('/').includes('..'))throw new Error('Unsafe/oversize PAK name: '+name);
   if(seen.has(name.toLowerCase()))throw new Error('Duplicate PAK name: '+name);seen.add(name.toLowerCase());
   const before=fs.statSync(file.full), data=fs.readFileSync(file.full), after=fs.statSync(file.full);
   if(before.mtimeMs!==after.mtimeMs||before.size!==after.size)throw new Error('Source changed while reading: '+name);
   if(offset+data.length>0x7fffffff)throw new Error('PAK exceeds signed 32-bit range');
   let written=0;while(written<data.length)written+=fs.writeSync(fd,data,written,data.length-written,offset+written);
   entries.push({name,offset,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});offset+=data.length;
  }
  const directory=Buffer.alloc(entries.length*64);
  entries.forEach((e,i)=>{directory.write(e.name,i*64,56,'ascii');directory.writeInt32LE(e.offset,i*64+56);directory.writeInt32LE(e.bytes,i*64+60);});
  fs.writeSync(fd,directory,0,directory.length,offset);
  const header=Buffer.alloc(12);header.write('PACK');header.writeInt32LE(offset,4);header.writeInt32LE(directory.length,8);fs.writeSync(fd,header,0,12,0);fs.fsyncSync(fd);
 }finally{fs.closeSync(fd);}
 return entries;
}
export function verifyPak(file) {
 const fd=fs.openSync(file,'r');
 try{
  const size=fs.fstatSync(fd).size,header=Buffer.alloc(12);if(fs.readSync(fd,header,0,12,0)!==12||header.toString('ascii',0,4)!=='PACK')throw new Error('Invalid PAK header');
  const start=header.readInt32LE(4),length=header.readInt32LE(8);if(start<12||length<0||length%64||start+length!==size)throw new Error('Invalid PAK directory');
  const data=Buffer.alloc(length);fs.readSync(fd,data,0,length,start);const entries=[];
  for(let p=0;p<length;p+=64){const name=data.toString('ascii',p,p+56).split('\0')[0],offset=data.readInt32LE(p+56),bytes=data.readInt32LE(p+60);if(offset<12||bytes<0||offset+bytes>start)throw new Error('Invalid PAK entry: '+name);entries.push({name,offset,bytes});}
  return entries;
 }finally{fs.closeSync(fd);}
}
