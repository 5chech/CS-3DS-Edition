extern "C" void CZDiag_Log(const char *format, ...);
#include <stdio.h>
/* Throwaway: the camera rides on living bots in a normal match, three seconds each. */
static bool CZFollow(CBasePlayer *me)
{
	static int mode=-1; static CBasePlayer *hidden; static float ready;
	if (mode<0) { FILE *f=fopen("sdmc:/3ds/cs3ds/shots/follow.on","rb"); mode=f!=NULL; if (f) fclose(f); }
	if (!mode) return false;
	me->pev->takedamage=DAMAGE_NO; me->pev->solid=SOLID_NOT; me->pev->movetype=MOVETYPE_NOCLIP; me->pev->flags|=FL_NOTARGET;
	if (!ready) { ready=gpGlobals->time+8; }
	if (gpGlobals->time<ready) return true;
	static bool said; if (!said) { said=true; CZDiag_Log("phase=bench_ready follow=1"); }
	CBasePlayer *alive[33]; int n=0;
	for (int i=2;i<=gpGlobals->maxClients;++i) { CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i)); if (p && p->IsAlive() && p->IsBot()) alive[n++]=p; }
	if (hidden) hidden->pev->effects&=~EF_NODRAW;
	hidden=NULL; if (!n) return true;
	CBasePlayer *p=alive[(int)(gpGlobals->time/3)%n]; hidden=p; p->pev->effects|=EF_NODRAW;
	UTIL_SetOrigin(me->pev,p->pev->origin+Vector(0,0,1)); me->pev->velocity=p->pev->velocity;
	me->pev->angles=p->pev->v_angle; me->pev->v_angle=p->pev->v_angle; me->pev->fixangle=1;
	return true;
}
static bool CZFlag(const char *n) { char f[80]; snprintf(f,sizeof(f),"sdmc:/3ds/cs3ds/shots/%s.on",n); FILE *h=fopen(f,"rb"); if (h) fclose(h); return h!=NULL; }
/* Throwaway: throw a real HE grenade at our own feet and log our health. */
static void CZNade(CBasePlayer *me)
{
	static float t0; static int step; static float last=-1;
	if (me->pev->health!=last) { last=me->pev->health; CZDiag_Log("phase=bench_nade t=%.1f health=%.0f armor=%.0f alive=%d ff=%.0f takedamage=%.0f",gpGlobals->time-t0,last,me->pev->armorvalue,me->IsAlive(),CVAR_GET_FLOAT("mp_friendlyfire"),me->pev->takedamage); }
	if (!t0) { t0=gpGlobals->time; CVAR_SET_FLOAT("bot_stop",1); }
	const float t=gpGlobals->time-t0;
	if (step==0 && t>12) { step=1; me->GiveNamedItem("weapon_hegrenade"); me->SelectItem("weapon_hegrenade"); CZDiag_Log("phase=bench_ready nade=1"); }
	if (t>13) { me->pev->v_angle.x=80; me->pev->angles.x=-26; me->pev->fixangle=1; }
	if (step==1 && t>14.5f) { step=2; CLIENT_COMMAND(me->edict(),"+attack\n"); }
	if (step==2 && t>16) { step=3; CLIENT_COMMAND(me->edict(),"-attack\n"); CZDiag_Log("phase=bench_nade thrown"); }
}
/* Throwaway: nine bots fight each other in front of a fixed camera and never die. They may move
   and take cover, but are put back when they stray. */
static void CZFight(CBasePlayer *me)
{
	static float ready, said; static bool set; static Vector eye, face; static Vector spots[33]; static int shots;
	me->pev->takedamage=DAMAGE_NO; me->pev->solid=SOLID_NOT; me->pev->movetype=MOVETYPE_NOCLIP; me->pev->flags|=FL_NOTARGET;
	if (!ready) ready=gpGlobals->time+8;
	if (gpGlobals->time<ready) return;
	if (!set) {
		eye=me->pev->origin; float best=0;
		for (int i=1;i<=gpGlobals->maxClients;++i) { CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i)); if (!p) continue;
			for (int a=0;a<16;++a) { UTIL_MakeVectors(Vector(0,a*22.5f,0)); TraceResult t;
				UTIL_TraceHull(p->pev->origin,p->pev->origin+gpGlobals->v_forward*900,ignore_monsters,human_hull,p->edict(),&t);
				if (t.flFraction>best+.01f) { best=t.flFraction; face=Vector(0,a*22.5f,0); eye=p->pev->origin; } } }
		UTIL_MakeVectors(face); int n[2]={0,0};
		for (int i=2;i<=gpGlobals->maxClients;++i) {
			CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i)); if (!p || !p->IsAlive()) continue;
			const int s=p->m_iTeam==CT; const int k=n[s]++; TraceResult t;
			Vector want=eye+gpGlobals->v_forward*((s ? 170 : 170+best*560)+(k&1)*45)+gpGlobals->v_right*(-90+k*45);
			UTIL_TraceHull(want+Vector(0,0,30),want-Vector(0,0,80),ignore_monsters,human_hull,p->edict(),&t);
			spots[i]=t.fStartSolid ? eye+gpGlobals->v_forward*(s ? 120 : 400) : t.vecEndPos;
		}
		CZDiag_Log("phase=bench_ready fight ct=%d t=%d open=%.2f",n[1],n[0],best); set=true;
	}
	{ static bool given; if (!given) { given=true; char item[32]; FILE *f=fopen("sdmc:/3ds/cs3ds/shots/give.on","rb"); if (f) { if (fscanf(f,"%31s",item)==1) { me->RemoveAllItems(FALSE); me->GiveNamedItem(STRING(ALLOC_STRING(item))); } fclose(f); } } }
	UTIL_SetOrigin(me->pev,eye); me->pev->velocity=g_vecZero; me->pev->angles=face; me->pev->v_angle=face; me->pev->fixangle=1;
	{ static int shot; static float next; if (!next) next=gpGlobals->time+6; static const bool shoot=CZFlag("shoot"); if (shoot && shot<4 && gpGlobals->time>=next) { next=gpGlobals->time+1.7f; ++shot; sprintf(czCapturePath,"sdmc:/3ds/cs3ds/shots/fight_%s-%d.raw",STRING(gpGlobals->mapname),shot); } }
	int firing=0;
	for (int i=2;i<=gpGlobals->maxClients;++i) {
		CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i)); if (!p || !p->IsAlive() || spots[i]==g_vecZero) continue;
		p->pev->health=100; p->pev->armorvalue=100; firing+=(p->pev->button&IN_ATTACK)!=0;
		if (p->m_pActiveItem && ((CBasePlayerWeapon *)p->m_pActiveItem)->m_iClip==0 && RANDOM_LONG(0,3)==0) ((CBasePlayerWeapon *)p->m_pActiveItem)->m_iClip=20;
		if ((p->pev->origin-spots[i]).Length()>220) { UTIL_SetOrigin(p->pev,spots[i]); p->pev->velocity=g_vecZero; }
	}
	shots+=firing; static int frames; ++frames;
	if (gpGlobals->time>said) { said=gpGlobals->time+5; CZDiag_Log("phase=bench_fight firing_avg=%.1f",(float)shots/frames); shots=frames=0; }
}
/* Throwaway: the camera visits up to 60 places of the map, four directions each, with the bots stopped.
   picture-hook.py logs the drawing time of each view. spot.on holds lines of "x y z yaw" to visit instead, two seconds
   each; with shoot.on a picture is taken at each. */
static void CZScan(CBasePlayer *me)
{
	static float ready; static int step=-1; static Vector eye[60]; static int n; static float next; static float yaw, yaws[60]; static bool fixed; static int shot=-1;
	me->pev->takedamage=DAMAGE_NO; me->pev->solid=SOLID_NOT; me->pev->movetype=MOVETYPE_NOCLIP; me->pev->flags|=FL_NOTARGET;
	if (!ready) ready=gpGlobals->time+8;
	if (gpGlobals->time<ready) return;
	if (step<0) {
		float x,y,z; FILE *f=fopen("sdmc:/3ds/cs3ds/shots/spot.on","rb");
		while (f && n<60 && fscanf(f,"%f %f %f %f",&x,&y,&z,&yaws[n])==4) { fixed=true; eye[n++]=Vector(x,y,z); }
		if (f) fclose(f);
		if (!fixed) {
			CVAR_SET_FLOAT("bot_stop",1);
			FOR_EACH_LL (TheNavAreaList, i) {
				if (n>=60) break;
				const Vector c=*TheNavAreaList[i]->GetCenter()+Vector(0,0,37); bool near_=false;
				for (int k=0;k<n && !near_;++k) near_=(eye[k]-c).Length()<300;
				if (!near_) eye[n++]=c;
			}
		}
		step=0; CZDiag_Log("phase=bench_ready scan=%d",n);
	}
	if (!fixed && gpGlobals->time>=next) { next=gpGlobals->time+0.35f; yaw=(step&3)*90; if (++step>n*4) { step=1; CZDiag_Log("phase=scan_done"); } }
	const int place=(int)((gpGlobals->time-ready)/2)%n; if (fixed) yaw=yaws[place];
	static const bool shoot=CZFlag("shoot"); if (shoot && fixed && place>shot && (gpGlobals->time-ready)-place*2>1) { shot=place; sprintf(czCapturePath,"sdmc:/3ds/cs3ds/shots/spot_%s-%02d.raw",STRING(gpGlobals->mapname),shot); }
	const Vector face(0,yaw,0); const Vector at=eye[fixed ? place : (step-1)/4];
	UTIL_SetOrigin(me->pev,at); me->pev->velocity=g_vecZero; me->pev->angles=face; me->pev->v_angle=face; me->pev->fixangle=1;
}
/* Throwaway: scenery that only the bomb destroys, with the real health and with 2000, which bots take for
   breakable (the rule before the fix). First each bot is pushed against it for twelve seconds, changing way every second.
   Then ordinary rounds, the two ways in turn, logging bots that attack for long without an enemy. */
extern int czWallShot[33];	// set by picture-hook.py where a bot shoots at scenery it touches
static void CZTough(CBasePlayer *me)
{
	static edict_t *boxes[8]; static float health[8]; static int n; static float ready, last, said;
	static float idle[2], since[33]; static int shots[2], frames[2], other[2], touched[2]; static int longs[2], plants[2], defused[2], bombed[2], rounds[2], played=-1; static bool c4, natural;
	me->pev->takedamage=DAMAGE_NO; me->pev->solid=SOLID_NOT; me->pev->movetype=MOVETYPE_NOCLIP; me->pev->flags|=FL_NOTARGET;
	if (!ready) ready=gpGlobals->time+8;
	if (gpGlobals->time<ready) return;
	if (!n) {
		CBaseEntity *e=NULL; while ((e=UTIL_FindEntityByClassname(e,"func_breakable"))!=NULL && n<8) if (e->pev->takedamage==DAMAGE_YES && e->pev->health>2000) { health[n]=e->pev->health; boxes[n++]=e->edict(); }
		CZDiag_Log("phase=bench_ready tough=%d",n); if (!n) n=-1;
	}
	if (n<0) return;
	const float dt=gpGlobals->time-last, t=gpGlobals->time-ready; last=gpGlobals->time; if (dt>0.5f) return;
	CHalfLifeMultiplay *rules=static_cast<CHalfLifeMultiplay *>(g_pGameRules); int old;
	if (t<12) old=(int)t&1; else {
		if (!natural) { natural=true; CZDiag_Log("phase=tough pushed: frames=%d/%d shot_at_it=%d/%d other_firing=%d/%d (new/old)",frames[0],frames[1],shots[0],shots[1],other[0],other[1]); CVAR_SET_FLOAT("sv_restart",1); CVAR_SET_FLOAT("mp_freezetime",1); CVAR_SET_FLOAT("mp_roundtime",2.5f); return; }
		const int now=rules->m_iNumCTWins+rules->m_iNumTerroristWins; if (now!=played) { if (played>=0 && now>played) { ++rounds[played&1]; CZDiag_Log("phase=tough rounds new=%d old=%d plants=%d/%d defused=%d/%d wall_attacks=%d/%d scenery_shots=%d/%d idle_firing_s=%.0f/%.0f",rounds[0],rounds[1],plants[0],plants[1],defused[0],defused[1],longs[0],longs[1],touched[0],touched[1],idle[0],idle[1]); } played=now; c4=false; }
		old=played&1;
	}
	for (int i=0;i<n;++i) { VARS(boxes[i])->health=old ? 2000 : health[i];
		if (!said) { Vector a=VARS(boxes[i])->absmin,b=VARS(boxes[i])->absmax,m=(a+b)*0.5f; for (int k=0;k<2;++k) { VARS(boxes[i])->health=k ? 2000 : health[i]; Vector from(a.x-20,m.y,m.z),to(b.x+20,m.y,m.z); CZDiag_Log("phase=tough_path box=%d rule=%s walk_through=%d",i,k ? "old" : "new",IsWalkableTraceLineClear(from,to,WALK_THRU_BREAKABLES)); } if (i==n-1) said=1; } }
	if (natural && !c4) { CBaseEntity *e=NULL; while ((e=UTIL_FindEntityByClassname(e,"grenade"))!=NULL) if (((CGrenade *)e)->m_bIsC4) { c4=true; ++plants[old]; } }
	if (natural) { static bool was; if (rules->m_bBombDefused && !was) ++defused[old]; was=rules->m_bBombDefused; }
	for (int i=2;i<=gpGlobals->maxClients;++i) {
		CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i)); if (!p || !p->IsBot() || !p->IsAlive()) { since[i]=0; continue; }
		CCSBot *bot=static_cast<CCSBot *>(p); const int wall=czWallShot[i]; czWallShot[i]=0; const bool fires=(p->pev->button&IN_ATTACK)!=0 && !bot->IsAttacking();
		if (!natural) {
			entvars_t *b=VARS(boxes[i%n]); const float y=b->absmin.y+b->size.y*(0.3f+0.05f*i);
			p->pev->takedamage=DAMAGE_NO; p->m_iTeam=CT;
			UTIL_SetOrigin(p->pev,Vector(b->absmin.x-17.5f,y,(b->absmin.z+b->absmax.z)*0.5f)); p->pev->velocity=Vector(200,0,0);
			// The first frames after a change still belong to the other way.
			if (t-(int)t<0.2f) continue;
			++frames[old]; if (wall) ++shots[old]; else if (fires) ++other[old];
			continue;
		}
		if (wall) ++touched[old];
		if (!fires || p->pev->velocity.Length2D()>60) { since[i]=0; continue; }
		idle[old]+=dt; const float before=since[i]; since[i]+=dt;
		if (before<4 && since[i]>=4 && bot->GetTask()!=CCSBot::PLANT_BOMB) { ++longs[old]; CZDiag_Log("phase=tough_wall rule=%s scenery=%d grenade=%d blind=%d team=%d at=%.0f,%.0f,%.0f yaw=%.0f",old ? "old" : "new",wall,bot->IsUsingGrenade(),bot->IsBlind(),p->m_iTeam,p->pev->origin.x,p->pev->origin.y,p->pev->origin.z,p->pev->v_angle.y); }
	}
}
/* Throwaway benchmark: eight living bots stand in an arc in front of the player. */
static void CZBench()
{
	static float ready=0; static Vector eye, face; static bool set;
	static Vector spots[33];
	CBasePlayer *me=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(1));
	if (!me || me->IsBot() || !me->IsAlive()) return;
	static int mode=-1; if (mode<0) mode=CZFlag("idle") ? 1 : CZFlag("nade") ? 2 : CZFlag("fight") ? 3 : CZFlag("scan") ? 4 : CZFlag("tough") ? 5 : 0;
	if (mode==4) { CZScan(me); return; }
	if (mode==5) { CZTough(me); return; }
	if (mode==3) { CZFight(me); return; }
	if (mode==2) { CZNade(me); return; }
	if (mode==1) { static bool said; if (!said) { said=true; CZDiag_Log("phase=bench_ready idle=1"); } return; }
	if (CZFollow(me)) return;
	CVAR_SET_FLOAT("bot_stop",1);
	me->pev->takedamage=DAMAGE_NO;
	if (!ready) { ready=gpGlobals->time+3; return; }
	if (gpGlobals->time<ready) return;
	if (!set) {
		eye=me->pev->origin; float best=0; Vector dir;
		for (int a=0;a<16;++a) {
			UTIL_MakeVectors(Vector(0,a*22.5f,0)); TraceResult t;
			UTIL_TraceLine(eye,eye+gpGlobals->v_forward*2000,ignore_monsters,me->edict(),&t);
			if (t.flFraction>best) { best=t.flFraction; face=Vector(0,a*22.5f,0); }
		}
		UTIL_MakeVectors(face);
		int n=0;
		for (int i=2;i<=gpGlobals->maxClients;++i) {
			CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
			if (!p || !p->IsAlive()) continue;
			TraceResult t;
			Vector want=eye+gpGlobals->v_forward*(130+40*(n/4))+gpGlobals->v_right*(-75+50*(n%4)+(n/4)*20);
			UTIL_TraceHull(want+Vector(0,0,20),want-Vector(0,0,60),ignore_monsters,human_hull,p->edict(),&t);
			spots[i]=t.fStartSolid ? eye+gpGlobals->v_forward*90 : t.vecEndPos; ++n;
		}
		CZDiag_Log("phase=bench_ready bots=%d yaw=%.0f open=%.2f",n,face.y,best);
		set=true;
	}
	UTIL_SetOrigin(me->pev,eye); me->pev->velocity=g_vecZero;
	me->pev->angles=face; me->pev->v_angle=face; me->pev->fixangle=1;
	for (int i=2;i<=gpGlobals->maxClients;++i) {
		CBasePlayer *p=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
		if (!p || !p->IsAlive() || spots[i]==g_vecZero) continue;
		p->pev->takedamage=DAMAGE_NO; p->pev->velocity=g_vecZero;
		if ((p->pev->origin-spots[i]).Length()>8) UTIL_SetOrigin(p->pev,spots[i]);
	}
}

