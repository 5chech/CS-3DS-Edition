/* Bots bought a grenade one round in three and seldom threw it: they took it out only early in
   the round, and put it away again. Included by cs_bot_update.cpp.

   A grenade is thrown where an enemy was just seen or heard, or ahead along the bot's route once
   the round is under way. Never at a spot with a team mate near it, and never into its own face.

   Whether it throws at all is a roll of the dice (CZGrenadeWorth). Every way a bot can come to
   throw goes through it; a bot that decides to save its grenade puts it away for a while. */

// The last grenades of all bots, to not send everything to one place at one time.
struct CZThrown { float time; int team; Vector spot; };
static CZThrown czThrown[8];
static int czThrownNext;

static bool CZGrenadeSpotClear(CCSBot *me, const Vector &spot)
{
	const Vector eye = me->pev->origin + me->pev->view_ofs;
	const float range = (spot - me->pev->origin).Length();
	if (range < 400.0f || range > 1600.0f)
		return false;

	TraceResult result;
	UTIL_TraceLine(eye, spot, ignore_monsters, ignore_glass, ENT(me->pev), &result);
	if (result.flFraction * (spot - eye).Length() < 250.0f) // a wall in front would send it back
		return false;

	for (int i = 1; i <= gpGlobals->maxClients; ++i)
	{
		CBasePlayer *player = static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
		if (player && player != me && player->IsAlive() && player->m_iTeam == me->m_iTeam
			&& (player->pev->origin - spot).Length() < 350.0f)
			return false;
	}
	return true;
}

/* sure: how sure the bot is that somebody is at the spot, 0 to 1. Uses only what the bot or its
   team mates have seen themselves. */
bool CCSBot::CZGrenadeWorth(const Vector &spot, float sure)
{
	const float now = gpGlobals->time;
	float chance = 0.25f + 0.55f * sure;

	// How many could be there: those the team has seen near the spot just now.
	CBasePlayer *seen[4];
	int known = 0, mates = 0, enemies = 0;
	for (int i = 1; i <= gpGlobals->maxClients; ++i)
	{
		CBasePlayer *player = static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
		if (!player || !player->IsAlive())
			continue;
		if (player->m_iTeam != m_iTeam)
		{
			if (player->m_iTeam == TERRORIST || player->m_iTeam == CT) ++enemies;
			continue;
		}
		++mates;
		if (!player->IsBot())
			continue;

		CCSBot *bot = static_cast<CCSBot *>(player);
		CBasePlayer *enemy = bot->GetEnemy();
		if (!enemy || !enemy->IsAlive() || bot->GetTimeSinceLastSawEnemy() > 5.0f
			|| (bot->m_lastEnemyPosition - spot).Length() > 450.0f)
			continue;
		int k = 0;
		while (k < known && seen[k] != enemy) ++k;
		if (k == known && known < 4) seen[known++] = enemy;
	}
	if (known > 1) chance *= known > 2 ? 1.7f : 1.4f;
	if (enemies == 1 && sure < 0.5f) chance *= 0.6f; // one left, who could be anywhere
	if (enemies > mates) chance *= 1.2f;

	// The bomb: planted, or lying where the bot knows it, it is worth fighting over.
	const CSGameState *state = GetGameState();
	const bool planted = state->IsBombPlanted(), loose = state->IsLooseBombLocationKnown();
	if (planted) chance *= 1.3f;
	if (planted || loose)
	{
		const Vector *bomb = state->GetBombPosition();
		if (bomb && (*bomb - spot).Length() < 600.0f) chance *= 1.5f;
	}
	else if (now - TheCSBots()->GetRoundStartTime() < 25.0f)
		chance *= 0.7f; // nothing has happened yet, it may be needed later
	if (IsCarryingBomb()) chance *= 0.8f;

	if (pev->health < 40.0f) chance *= 1.25f; // may not get to use it later
	chance *= RANDOM_FLOAT(0.6f, 1.4f);

	// Others have just thrown: each one makes the next less likely, above all at the same place.
	for (int i = 0; i < ARRAYSIZE(czThrown); ++i)
	{
		const float age = now - czThrown[i].time;
		if (!czThrown[i].time || age < 0.0f || age > 15.0f)
			continue;
		if ((czThrown[i].spot - spot).Length() < 700.0f) chance *= age < 6.0f ? 0.3f : 0.6f;
		else if (czThrown[i].team == m_iTeam) chance *= 0.75f;
	}

	if (RANDOM_FLOAT(0.0f, 1.0f) >= Q_min(chance, 0.85f))
	{
		m_czNadeSave = now + RANDOM_FLOAT(4.0f, 12.0f);
		return false;
	}
	CZThrown &mine = czThrown[czThrownNext++ % ARRAYSIZE(czThrown)];
	mine.time = now;
	mine.team = m_iTeam;
	mine.spot = spot;
	return true;
}

// The grenade is in hand already, from the start of the round. Throws it or puts it away.
void CCSBot::CZGrenadeInHand(const Vector *spot, float sure)
{
	if (m_isWaitingToTossGrenade)
		return;
	if (m_czNadeUntil > 0.0f || (gpGlobals->time >= m_czNadeSave && CZGrenadeWorth(*spot, sure)))
		ThrowGrenade(spot);
	else
		EquipBestWeapon(MUST_EQUIP);
}

void CCSBot::CZGrenadeThink()
{
	const float now = gpGlobals->time;

	if (m_czNadeUntil > 0.0f)
	{
		// In hand: the pin is held while the arm comes up, then the throw is lined up.
		if (now > m_czNadeUntil || !IsUsingGrenade())
		{
			m_czNadeUntil = 0.0f;
		}
		else if (IsEnemyVisible() && (m_lastEnemyPosition - pev->origin).Length() < 500.0f)
		{
			m_czNadeUntil = 0.0f;
			EquipBestWeapon(MUST_EQUIP); // no time for this
		}
		else if (now > m_czNadeThrowAt && !m_isWaitingToTossGrenade)
		{
			m_czNadeThrowAt = m_czNadeUntil; // once
			ThrowGrenade(&m_czNadeSpot);
		}
		return;
	}

	if (now < m_czNadeCheck || now < m_czNadeSave)
		return;

	m_czNadeCheck = now + RANDOM_FLOAT(0.4f, 0.8f);

	if (!TheCSBots()->AllowGrenades() || !HasGrenade() || IsSafe() || IsEnemyVisible()
		|| IsDefusingBomb() || IsEscapingFromBomb() || IsUsingLadder() || IsUsingGrenade())
		return;

	Vector spot;
	float sure;
	const float unseen = GetTimeSinceLastSawEnemy();
	const Vector *noise = IsNoiseHeard() ? GetNoisePosition() : NULL;
	if (unseen < 5.0f && CZGrenadeSpotClear(this, m_lastEnemyPosition))
	{
		spot = m_lastEnemyPosition;
		sure = 1.0f - 0.12f * unseen;
	}
	else if (noise && CZGrenadeSpotClear(this, *noise))
	{
		spot = *noise;
		sure = 0.4f;
	}
	else if (!IsWellPastSafe() || RANDOM_FLOAT(0.0f, 100.0f) > 25.0f
		|| !FindGrenadeTossPathTarget(&spot) || !CZGrenadeSpotClear(this, spot))
		return;
	else
		sure = 0.05f;

	if (IsSniper() || !CZGrenadeWorth(spot, sure) || !EquipGrenade())
		return;

	m_czNadeSpot = spot;
	m_czNadeThrowAt = now + 1.0f;
	m_czNadeUntil = now + 4.5f;
}

