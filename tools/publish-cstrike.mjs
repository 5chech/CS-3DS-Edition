import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {parseNav} from './asset-audit.mjs';
import {lanMaps} from './lan-assets.mjs';
import {collectAssets,writePak,verifyPak} from './game-data-pak.mjs';
const project=process.cwd(),root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
function check(script,args){const r=spawnSync(process.execPath,[script,root,...args],{encoding:'utf8',maxBuffer:4*1024*1024});if(r.error||r.status)throw Error(r.error?.message||r.stderr||r.stdout);console.log(r.stdout.trim());}
check('tools/check-cstrike-abi.mjs',[]);check('tools/publish-baseline.mjs',['--audit-only']);
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
if(!read('Xash3DS/engine/common/launcher.c').includes('"-game","cstrike"')||!read('Xash3DS/engine/platform/ctr/cz_build_id.h').includes('cs-0026'))throw Error('CS startup/build identity not configured');
const launcherSource = read('Xash3DS/engine/common/launcher.c');
const argumentText = /baseline_args\[\] = \{([^}]+)\}/s.exec(launcherSource)?.[1] ?? '';
const argumentsList = [...argumentText.matchAll(/"([^"]*)"/g)].map(match => match[1]);
const mapIndex = argumentsList.indexOf('+menu_main');
if (!argumentsList.includes('-noip')) throw Error('Offline loopback profile required');
if (mapIndex < 0 || argumentsList.includes('+map')) throw Error('Menu startup required');
for (const [argument, value] of [['+deathmatch', '1'], ['+coop', '0'], ['+maxplayers', '2']]) {
    const index = argumentsList.indexOf(argument);
    if (index < 0 || index >= mapIndex || argumentsList[index + 1] !== value)
        throw Error('CS multiplayer startup missing ' + argument + ' ' + value);
}
const heapFile=path.join(root,'logs/linear-heap-setting.bin');
const dumped=spawnSync('C:/devkitPro/devkitARM/bin/arm-none-eabi-objcopy.exe',['-O','binary','-j','.data.__ctru_linear_heap_size',path.join(root,'Xash3DS/build/host.o'),heapFile],{encoding:'utf8'});
if(dumped.status||!fs.existsSync(heapFile))throw Error('Cannot verify compiled heap profile');
const heapBytes=fs.readFileSync(heapFile);
if(heapBytes.length!==4||heapBytes.readUInt32LE()!==28*1024*1024)throw Error('Compiled CS heap profile differs from 28 MiB');
const binary=fs.readFileSync(path.join(root,'Xash3DS/cs3ds.3dsx'));
const lanMetadata=JSON.parse(read('lan-compatibility.json'));
const lanSources=['upstreams.json','tools/configure-cstrike.mjs','tools/configure-lan.mjs','tools/configure-lobby.mjs','tools/configure-polish.mjs','tools/configure-match.mjs','tools/lan-assets.mjs',...fs.readdirSync('native/cstrike').sort().map(f=>'native/cstrike/'+f),...fs.readdirSync('native/third_party/qrcodegen').sort().map(f=>'native/third_party/qrcodegen/'+f)];
const sourceDigest=createHash('sha256');for(const f of lanSources)sourceDigest.update(f).update(fs.readFileSync(f));
const currentMaps=lanMaps(), dataDigest=createHash('sha256').update(JSON.stringify(currentMaps));
for(const f of ['BotProfile.db','BotChatter.db'])dataDigest.update(fs.readFileSync('Half-Life/czero/'+f));
const expectedIdentity='cs-0026-'+sourceDigest.digest('hex').slice(0,12)+'-'+dataDigest.digest('hex').slice(0,12);
if(lanMetadata.identity!==expectedIdentity || !binary.includes(Buffer.from(expectedIdentity)))throw Error('LAN executable/source/data fingerprint mismatch');
if(!read('Xash3DS/engine/common/netchan.h').includes('MULTIPLAYER_BACKUP\t\t32'))throw Error('LAN history profile mismatch');
if(read('regamelite/dlls/client.cpp').includes('#Only_1_Team_Change'))throw Error('Handheld team-change gate remains in prepared server');
for (const marker of ['cs-0026', 'phase=client_entities_reserved', 'phase=client_entities_ready', 'dll_file_alloc_failed', 'phase=indexed_slot', 'phase=wad_register', 'phase=wad_open', 'phase=cs_bindings', 'phase=touch_key', 'phase=cs_controls_ready', 'phase=cs_rules', 'phase=bottom_menu_select', 'phase=tga_decode', 'phase=shared_player_model', 'phase=overview_skipped', 'phase=weapon_timing', 'phase=local_history', 'phase=overview_header_skipped', 'phase=active_weapon', 'cz_radar_size']) {
    if (!binary.includes(Buffer.from(marker))) throw Error('Missing compiled CS marker: '+marker);
}
if(process.argv.includes('--audit-only'))process.exit(0);
const generatedArg=process.argv.find(arg=>arg.startsWith('--generated-nav='));
const generatedPack=generatedArg?.slice('--generated-nav='.length);
if(generatedArg && (!generatedPack || !process.argv.includes('--executable-only')))
 throw Error('Generated navigation requires --executable-only and a pack path');
let generatedNavigation;
if(generatedPack) {
 const bytes=fs.readFileSync(generatedPack);
 const entries=verifyPak(generatedPack);
 const navManifest=JSON.parse(fs.readFileSync(path.join(path.dirname(generatedPack),'manifest.json'),'utf8'));
 const sha=data=>createHash('sha256').update(data).digest('hex');
 const expected=new Map(currentMaps.map(map=>[map.name,map.sha256]));
 if(sha(bytes)!==navManifest.packSha256 || entries.length!==expected.size || navManifest.maps.length!==expected.size)
  throw Error('The generated navigation pack must cover the full current map list');
 for(const entry of entries) {
  const name=/^maps\/([a-z0-9_]+)\.nav$/.exec(entry.name)?.[1];
  const record=navManifest.maps.find(map=>map.map===name);
  const nav=bytes.subarray(entry.offset,entry.offset+entry.bytes);
  if(!expected.has(name) || !record || record.bspSha256!==expected.get(name) || record.navSha256!==sha(nav))
   throw Error('Generated navigation identity differs for '+entry.name);
  const bspSize=fs.statSync(path.join('Half-Life/cstrike/maps',name+'.bsp')).size;
  if(!parseNav(nav,bspSize).bspSizeMatches)throw Error('Generated navigation header differs for '+entry.name);
  expected.delete(name);
 }
 generatedNavigation={bytes, entries, manifest:navManifest};
}

const stamp=new Date().toISOString().replaceAll(/[:.]/g,'-'),staging=path.join(root,'cs-delivery-'+stamp);
const data=path.join(staging,'game-data/3ds/cs3ds/runtime/cstrike'),app=path.join(staging,'sd-card/3ds/cs3ds');fs.mkdirSync(data,{recursive:true});fs.mkdirSync(app,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex');
const menuArtArg=process.argv.find(arg=>arg.startsWith('--menu-art='));
if(menuArtArg){
 const artwork=fs.readFileSync(menuArtArg.slice('--menu-art='.length));
 const mapStride=32+120*78*2;
 const header=artwork.subarray(0,8).toString();
 const banks=header==='CZMENU04' ? 2 : header==='CZMENU03' ? 1 : 0;
 if(!banks || artwork.length!==162872+banks*currentMaps.length*mapStride ||
    Array.from({length:banks},(_,bank)=>bank).some(bank=>currentMaps.some((m,i)=>{
     const offset=162872+(bank*currentMaps.length+i)*mapStride;
     return artwork.subarray(offset,offset+32).toString().split(String.fromCharCode(0))[0]!==m.name;
    })))
  throw Error('Invalid handheld menu artwork pack');
 fs.writeFileSync(path.join(app,'cs-menu-art.bin'),artwork);
 fs.writeFileSync(path.join(staging,'MENU_ART.txt'),
  'Copy cs-menu-art.bin next to cs3ds.3dsx on the SD card. This local artwork pack uses the supplied reference deck. Map artwork comes from your installed CS 1.6 files and local emulator captures, where supplied. For private testing only.\nArtwork SHA256 '+hash(artwork)+'\n');
}
if(binary.toString('ascii',0,4)!=='3DSX')throw Error('Invalid executable');fs.writeFileSync(path.join(app,'cs3ds.3dsx'),binary,{flag:'wx'});
let files=[],loose=[],gameDataMiB=0,dataRequirement;
if(!process.argv.includes('--executable-only')) {
files=writePak(collectAssets(path.resolve('Half-Life/cstrike')),path.join(data,'pak0.pak'));
const entries=verifyPak(path.join(data,'pak0.pak'));
for(const name of ['maps/de_dust2.bsp','models/v_knife.mdl','models/player/urban/urban.mdl','delta.lst'])if(!entries.some(e=>e.name.toLowerCase()===name))throw Error('Required CS asset missing: '+name);
for(const f of fs.readdirSync('Half-Life/cstrike'))if(/\.wad$/i.test(f)){fs.copyFileSync(path.join('Half-Life/cstrike',f),path.join(data,f));loose.push({name:f,sha256:hash(fs.readFileSync(path.join(data,f)))});}
fs.copyFileSync('Half-Life/cstrike/liblist.gam',path.join(data,'liblist.gam'));
for(const f of ['cs3ds.cfg','valve.rc'])fs.copyFileSync(path.join('native/cstrike',f),path.join(data,f));
gameDataMiB=(fs.statSync(path.join(data,'pak0.pak')).size+loose.reduce((sum,f)=>sum+fs.statSync(path.join(data,f.name)).size,0))/1048576;
} else if(!generatedNavigation) {
 const previous='dist/cstrike-2026-12-01T11-10-10-771Z';
 const original=fs.readFileSync(path.join(previous,'game-data-manifest.json'));
 fs.writeFileSync(path.join(staging,'required-game-data-manifest.json'),original);
 dataRequirement={sourceBuild:previous,assetManifestSha256:hash(original),note:'Reuse the previously uploaded cstrike and valve folders. No game-data changes in cs-0026.'};
}

let botEntries, botPak;
const wallpaperArg=process.argv.find(arg=>arg.startsWith('--wallpaper='));
if(wallpaperArg) {
 // Only the project's own default picture goes out. The game lists the pictures it finds.
 const picture=fs.readFileSync(wallpaperArg.slice('--wallpaper='.length));
 if(picture.toString('ascii',0,2)!=='BM')throw Error('Wallpaper must be a BMP');
 fs.mkdirSync(path.join(app,'wallpapers'),{recursive:true});
 fs.writeFileSync(path.join(app,'wallpapers/5.bmp'),picture,{flag:'wx'});
}
if(generatedNavigation) {
 const runtime=path.join(app,'runtime/cstrike');
 fs.mkdirSync(runtime,{recursive:true});
 botPak=path.join(runtime,'cs-generated-nav.pak');
 fs.writeFileSync(botPak,generatedNavigation.bytes,{flag:'wx'});
 fs.writeFileSync(path.join(staging,'generated-nav-manifest.json'),JSON.stringify(generatedNavigation.manifest,null,2)+'\n');
 botEntries=generatedNavigation.entries;
 dataRequirement={note:'Copy the loose Steam Counter-Strike cstrike and valve folders into the app runtime folder. The included generated navigation is loaded automatically.'};
} else {
 const compatibleMaps=lanMaps().filter(m=>m.nav);
 const botFiles=['BotProfile.db','BotChatter.db',...compatibleMaps.map(m=>'maps/'+m.name+'.nav')];
 botPak=path.join(data,'cz-bots.pak');
 botEntries=writePak(botFiles.map(relative=>({relative,full:path.resolve('Half-Life/czero',relative)})),botPak);
 verifyPak(botPak);
 if (dataRequirement) dataRequirement.note='Reuse cstrike and valve. Add the small local cz-bots.pak for matching navigation on the installed maps.';
}
gameDataMiB+=fs.statSync(botPak).size/1048576;

const configFiles=['tools/configure-lobby.mjs','tools/configure-polish.mjs','tools/configure-match.mjs','tools/lan-assets.mjs','tools/configure-lan.mjs','tools/prepare-cstrike.mjs','tools/configure-cstrike.mjs','tools/build-cstrike.ps1','tools/namespace-cstrike.mjs','tools/check-cstrike-abi.mjs','tools/publish-cstrike.mjs',...fs.readdirSync('native/cstrike').map(f=>'native/cstrike/'+f)];
const compiler=spawnSync('C:/devkitPro/devkitARM/bin/arm-none-eabi-gcc.exe',['--version'],{encoding:'utf8'});
const packages=spawnSync('C:/devkitPro/msys2/usr/bin/pacman.exe',['-Q'],{encoding:'utf8',env:{...process.env,PATH:'C:/devkitPro/msys2/usr/bin;'+process.env.PATH}});
if(compiler.status||packages.status)throw Error('Toolchain metadata unavailable');
const manifest={schema:1,kind:'Counter-Strike local Wi-Fi and multi-map bot pilot',lanCompatibility:JSON.parse(read('lan-compatibility.json')),buildId:'cs-0026',hardwareTested:false,createdAt:new Date().toISOString(),outputSha256:hash(binary),elfSha256:hash(fs.readFileSync(path.join(root,'Xash3DS/cs3ds.elf'))),debugDirectory:path.relative(project,root),deploymentPath:'sd-card/3ds/cs3ds/cs3ds.3dsx',sourcePreparation:JSON.parse(read('cstrike-preparation.json')),baselinePreparation:JSON.parse(read('preparation.json')),toolchain:{compiler:compiler.stdout,packages:packages.stdout},configurationHashes:Object.fromEntries(configFiles.map(f=>[f,hash(fs.readFileSync(f))])),symbolMapHashes:Object.fromEntries(['client','server','mainui'].map(n=>[n,hash(fs.readFileSync(path.join(root,'symbol-maps',n+'-all.txt')))])),abiReport:JSON.parse(read('abi/report.json')),strongSymbolCollisions:0,instructionScanCandidates:0,memoryExperiment:{linearHeapBytes:28*1024*1024,offlineHistoryFrames:16,lanHistoryFrames:32,originalMultiplayerHistoryFrames:128,offlinePacketHistoryBytesSaved:7311360,optionalOverviewMaxPixels:262144,clientEntityReservation:"GI->max_edicts before map precache",indexedScratchPayloadBytes:1048576,dllFileSingleBuffer:true,studioLogLimit:256,hardwareValidated:false},requiresExistingValveData:true,gameDataMiB,dataRequirement};
fs.writeFileSync(path.join(staging,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
fs.writeFileSync(path.join(staging,'game-data-manifest.json'),JSON.stringify({files,looseWads:loose,botFiles:botEntries,botPakSha256:hash(fs.readFileSync(botPak))},null,2)+'\n');
fs.copyFileSync('docs/CSTRIKE_TEST.md',path.join(staging,'TESTING.md'));
fs.copyFileSync('docs/LAN_TEST.md',path.join(staging,'LOCAL_WIFI.md'));
fs.copyFileSync(path.join(root,'lan-compatibility.json'),path.join(staging,'lan-compatibility.json'));
for(const [label,folder]of [['engine','Xash3DS'],['client','csclient'],['server','regamelite']])for(const f of fs.readdirSync(path.join(root,folder)))if(/^(COPYING|LICENSE)(\.|$)/i.test(f)&&fs.statSync(path.join(root,folder,f)).isFile())fs.copyFileSync(path.join(root,folder,f),path.join(staging,label+'-'+f));
fs.writeFileSync(path.join(staging,'SOURCE.txt'),'Local experimental test only. Corresponding pinned source: upstreams.json and source/. Build transformations: tools/prepare-cstrike.mjs, tools/configure-cstrike.mjs and native/cstrike/. Full prepared sources/debug ELF/map/logs: '+manifest.debugDirectory+'\nBuild command: tools/build-cstrike.ps1\nPer-file upstream notices remain in the source snapshots. Do not redistribute private game-data.\n');
if(hash(fs.readFileSync(path.join(app,'cs3ds.3dsx')))!==manifest.outputSha256)throw Error('Staged executable differs');
if(process.argv.includes('--release')) {
 if(!menuArtArg || !wallpaperArg || !generatedNavigation)throw Error('A release needs --menu-art, --wallpaper and --generated-nav');
 // The folder a player downloads: everything except their own Counter-Strike files.
 const version=/CZ_RELEASE_VERSION "([^"]+)"/.exec(fs.readFileSync('native/cstrike/cz_update_version.h','utf8'))[1];
 const release=path.join(staging,'release','CS-3DS-Edition-'+version);
 fs.cpSync(path.join(staging,'sd-card'),release,{recursive:true});
 fs.mkdirSync(path.join(release,'3ds/cs3ds/runtime/valve'),{recursive:true});
 fs.writeFileSync(path.join(release,'3ds/cs3ds/runtime/PUT valve AND cstrike HERE.txt'),
  'Copy the valve and cstrike folders from your own Half-Life install into this folder.\r\nIf asked about the cstrike folder, choose to merge.\r\n');
 fs.writeFileSync(path.join(release,'HOW TO INSTALL.txt'),
  fs.readFileSync('native/cstrike/HOW_TO_INSTALL.txt','utf8').replaceAll('\r\n','\n').replaceAll('{version}',version).replaceAll('\n','\r\n'));
 for(const f of fs.readdirSync(staging))if(/^(engine|client|server)-(COPYING|LICENSE)/i.test(f))fs.copyFileSync(path.join(staging,f),path.join(release,f));
}
const destination=path.join(project,'dist','cstrike-'+stamp);
if(!destination.startsWith(path.join(project,'dist')+path.sep)||!staging.startsWith(path.join(project,'build')+path.sep))throw Error('Delivery move outside project roots');
fs.renameSync(staging,destination);console.log('Published CS candidate: '+destination);console.log('Data addition: '+manifest.gameDataMiB.toFixed(1)+' MiB. Executable SHA256 '+manifest.outputSha256);
