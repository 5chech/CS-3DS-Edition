import fs from 'node:fs';import path from 'node:path';
export function configurePolish(root,edit) {
 const input='Xash3DS/engine/platform/ctr/in_ctr.c';
 // Present one completed bottom frame; the display buffer must never be painted live.
 const f=path.join(root,input);let s=fs.readFileSync(f,'utf8').replaceAll('\r\n','\n');
 const a=s.indexOf('static void DrawSubscreen()'),b=s.indexOf('static void RescaleAnalog',a);
 if(a<0||b<0)throw Error('Bottom presentation source context');
 s=s.slice(0,a)+'static void DrawSubscreen(void) { CZUI_Refresh(); }\n\n'+s.slice(b);
 s=s.replace('static uint16_t *framebuffer;','').replace('framebuffer = (uint16_t*)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, NULL, NULL);','CZUI_Present(keyboard_enabled,shift_pressed);');
 s=s.replace('if (hidKeysDown() & ~KEY_TOUCH) CZUI_Wake();','if (hidKeysDown() & (KEY_START|KEY_SELECT)) CZUI_Wake();');
 s=s.replace('if(CZUI_Dirty()) DrawSubscreen();','if(CZUI_Dirty()) CZUI_Present(keyboard_enabled,shift_pressed);');
 s=s.replace('Key_Event( activeKeys[i], true );',"if(cls.key_dest==key_game && activeKeys[i]=='b')CZUI_Wake();\n\t\t\tKey_Event( activeKeys[i], true );");
 fs.writeFileSync(f,s);
 const host='Xash3DS/engine/common/host.c';
 edit(host,'gfxSetDoubleBuffering(GFX_BOTTOM, false);','gfxSetDoubleBuffering(GFX_BOTTOM, true);');
 edit(host,'Cbuf_AddText( va("exec %s\\n", t->filenames[i] ) );','if(!Q_stricmp(t->filenames[i],"userconfig.d/mapcheck.cfg") && !FS_FileExists("cz-test-mode.flag",true)) {\n CZDiag_Log("phase=test_script_skipped");continue;\n }\n\t\tCbuf_AddText( va("exec %s\\n", t->filenames[i] ) );');
 // Inventory requests can arrive before the server's new viewmodel snapshot.
 const studio='Xash3DS/engine/client/gl_studio.c';
 edit(studio,'#include "common.h"','#include "common.h"\n#include "platform/ctr/cz_controls.h"');
 edit(studio,'void R_RunViewmodelEvents( void )\n{','void R_RunViewmodelEvents( void )\n{\n if(!CZCS_ViewmodelEvents())return;');
 const ammo='csclient/cl_dll/hud/ammo.cpp';
 edit(ammo,'#include "hud.h"','#include "hud.h"\n#include "cz_touch_ui.h"');
 const ammoPath=path.join(root,ammo);let ammoText=fs.readFileSync(ammoPath,'utf8');
 if(!ammoText.includes('CZCS_WeaponSwitch();')) {
  if(ammoText.split('ServerCmd(wsp->szName);').length!==3)throw Error('Expected both inventory wheel commands');
  fs.writeFileSync(ammoPath,ammoText.replaceAll('ServerCmd(wsp->szName);','if(!m_pWeapon || wsp->iId!=m_pWeapon->iId)CZCS_WeaponSwitch();\n\t\t\t\t\t\tServerCmd(wsp->szName);'));
 }

 const red='csclient/cl_dll/hud/hud_redraw.cpp';
 edit(red,'\tm_iIntermission = intermission;','\tCZUI_Intermission(intermission);\n\tm_iIntermission = intermission;');
 edit('csclient/cl_dll/hud/flashlight.cpp','int CHudFlashlight::Draw(float flTime)\n{','int CHudFlashlight::Draw(float flTime)\n{\n return 1; // Half-Life battery HUD is not part of the CS handheld HUD.');
 const icons='csclient/cl_dll/hud/status_icons.cpp';
 edit(icons,'SPR_DrawAdditive( 0, x, y, &m_IconList[i].rc );',`float factor=(!strcmp(m_IconList[i].szSpriteName,"buyzone") || !strcmp(m_IconList[i].szSpriteName,"c4")) ? 1.30f : 1.0f;
            int width=(int)((m_IconList[i].rc.right-m_IconList[i].rc.left)*factor+0.5f);
            int height=(int)((m_IconList[i].rc.bottom-m_IconList[i].rc.top)*factor+0.5f);
            gEngfuncs.pfnSPR_DrawGeneric(0,x,y,&m_IconList[i].rc,1,1,width,height);`);
 edit(icons,'y += ( m_IconList[i].rc.bottom - m_IconList[i].rc.top ) + 5;','y += height + 5;');
 // The legacy engine used explicit destination dimensions as texture dimensions.
 const game='Xash3DS/engine/client/cl_game.c';
 edit(game,'int\ttexnum;\n\n\tif( width == -1 && height == -1 )','int\ttexnum;\n\tqboolean explicitSize=width>0 && height>0;\n\n\tif( width == -1 && height == -1 )');
 edit(game,'rc = *prc;\n\n\t\t// Sigh!', 'rc = *prc;\n\t\tint sourceWidth=(int)width,sourceHeight=(int)height;\n\t\tif(explicitSize)R_GetSpriteParms(&sourceWidth,&sourceHeight,NULL,frame,clgame.ds.pSprite);\n\n\t\t// Sigh!');
 const gamePath=path.join(root,game);let gameText=fs.readFileSync(gamePath,'utf8');
 const ga=gameText.indexOf('static void SPR_DrawGeneric('),gb=gameText.indexOf('/*',gameText.indexOf('R_DrawStretchPic(',ga));
 if(ga<0 || gb<ga)throw Error('Sprite crop scaling context');
 let body=gameText.slice(ga,gb);
 body=body.replaceAll('rc.left >= width','rc.left >= sourceWidth').replaceAll('rc.top >= height','rc.top >= sourceHeight').replaceAll('rc.right > width ) rc.right = width','rc.right > sourceWidth ) rc.right = sourceWidth').replaceAll('rc.bottom > height ) rc.bottom = height','rc.bottom > sourceHeight ) rc.bottom = sourceHeight');
 body=body.replaceAll('/ width;','/ sourceWidth;').replaceAll('/ height;','/ sourceHeight;');
 body=body.replace('width = rc.right - rc.left;','if(!explicitSize)width = rc.right - rc.left;').replace('height = rc.bottom - rc.top;','if(!explicitSize)height = rc.bottom - rc.top;');
 fs.writeFileSync(gamePath,gameText.slice(0,ga)+body+gameText.slice(gb));
 const bar='csclient/cl_dll/hud/statusbar.cpp';
 edit(bar,'int Y_START = ScreenHeight - YRES(32 + 4);','float textScale=1.0f/(gHUD.m_flScale>0 ? gHUD.m_flScale : 0.6f);\n\tint Y_START = ScreenHeight - (int)(45*textScale);');
 edit(bar,'DrawUtils::ConsoleStringSize( m_szStatusBar[i], &TextWidth, &TextHeight );','TextWidth=(int)(DrawUtils::HudStringLen(m_szStatusBar[i])*textScale);\n\t\tTextHeight=(int)(13*textScale+0.5f);');
 edit(bar,'DrawUtils::DrawConsoleString( x, y, m_szStatusBar[i] );','const float *color=m_pflNameColors[i] ? m_pflNameColors[i] : &g_ColorYellow.x;\n\t\tDrawUtils::DrawHudString(x,y,ScreenWidth-4,m_szStatusBar[i],(int)(color[0]*255),(int)(color[1]*255),(int)(color[2]*255),textScale,true);');
}
