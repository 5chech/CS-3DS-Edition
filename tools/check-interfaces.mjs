import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function define(file,key){const text=fs.readFileSync(path.join(root,file),'utf8');const value=new RegExp('^\\s*#define\\s+'+key+'\\s+(\\d+)','m').exec(text)?.[1];if(!value)throw new Error(`Missing ${key} in ${file}`);return Number(value);}
function inspect(base){return {render:define(base+'/common/render_api.h','CL_RENDER_INTERFACE_VERSION'),mobility:define(base+'/engine/mobility_int.h','MOBILITY_API_VERSION'),client:define(base+'/engine/cdll_int.h','CLDLL_INTERFACE_VERSION')};}
const engine=inspect('source/Xash3DS'),portableClient=inspect('source/cs16-client');
const result={scope:'Header version comparison only. Matching constants do not prove structure layout or runtime compatibility.',engine,portableClient,portableVersionsMatch:Object.keys(engine).every(k=>engine[k]===portableClient[k])};
if(fs.existsSync(path.join(root,'research/cs16-client-modern/common/render_api.h'))){result.modernClient=inspect('research/cs16-client-modern');result.modernVersionsMatch=Object.keys(engine).every(k=>engine[k]===result.modernClient[k]);}
console.log(JSON.stringify(result,null,2));
if(!result.portableVersionsMatch) process.exitCode=2;
