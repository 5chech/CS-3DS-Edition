#pragma once
bool CZLobby_Think();
void CZLobby_Reset();
void CZLobby_Disconnect(int index);
bool CZLobby_Command(CBasePlayer *player,const char *command);
void CZLobby_Player(CBasePlayer *player);
bool CZLobby_Waiting();
bool CZLobby_ReserveSlot();

bool CZLobby_BalanceBots();

void CZLobby_Round();
