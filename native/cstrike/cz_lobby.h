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

// Match rules (cz_rules): 0 endless, 1 thirty rounds with a side swap, 2 fifteen rounds.
void CZMatch_RoundEnd(int winStatus);
bool CZMatch_Holds();
