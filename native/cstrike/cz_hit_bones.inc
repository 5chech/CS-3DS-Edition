/* Hit boxes of a player for a bullet. The original posed all 55 bones of up to
   five animations. Only the bones that carry a hit box and their parents matter,
   and each needs either the walk or the aim, never both. Same result. */
struct czhitbox_t { int bone, group; float mins[3], maxs[3]; }; // mstudiobbox_t

struct czhitbones_t
{
	const studiohdr_t *header;
	int length, count;
	unsigned char bone[MAXSTUDIOBONES], legs[MAXSTUDIOBONES];
};

static const czhitbones_t *CZ_HitBones(const studiohdr_t *header)
{
	static czhitbones_t known[16];
	static int next;
	for (int i = 0; i < 16; ++i)
		if (known[i].header == header && known[i].length == header->length)
			return &known[i];

	czhitbones_t *found = &known[next];
	next = (next + 1) & 15;
	const mstudiobone_t *bones = (const mstudiobone_t *)((const byte *)header + header->boneindex);
	const czhitbox_t *box = (const czhitbox_t *)((const byte *)header + header->hitboxindex);
	bool need[MAXSTUDIOBONES] = {};
	for (int i = 0; i < header->numhitboxes; ++i)
		for (int j = box[i].bone; j >= 0 && !need[j]; j = bones[j].parent)
			need[j] = true;

	int copy = 1;
	found->count = 0;
	for (int i = 0; i < header->numbones; ++i)
	{
		if (!strcmp(bones[i].name, "Bip01 Spine"))
			copy = 0;
		else if (bones[i].parent >= 0 && !strcmp(bones[bones[i].parent].name, "Bip01 Pelvis"))
			copy = 1;
		if (!need[i])
			continue;
		found->bone[found->count] = i;
		found->legs[found->count++] = copy;
	}
	found->header = header;
	found->length = header->length;
	return found;
}

static inline void CZ_BlendPos(float *a, const float *b, float s)
{
	for (int i = 0; i < 3; ++i)
		a[i] = a[i] * (1.0f - s) + b[i] * s;
}

// False when the sequence is not a nine-way aim pose.
static bool CZ_PoseHitBones(model_t *model, float frame, int sequence, const vec_t *angles, const vec_t *origin, const byte *controller, const edict_t *ent)
{
	const studiohdr_t *header = g_pstudiohdr;
	if (header->numhitboxes <= 0)
		return false;

	mstudiobone_t *bones = (mstudiobone_t *)((byte *)header + header->boneindex);
	mstudioseqdesc_t *first = (mstudioseqdesc_t *)((byte *)header + header->seqindex), *seq = first + sequence;
	if (seq->numblends != 9)
		return false;

	float adj[MAXSTUDIOCONTROLLERS];
	StudioCalcBoneAdj(0, adj, controller, controller, 0);
	const float f = StudioEstimateFrame(frame, seq);
	const int whole = (int)f;
	const float part = f - whole;

	// The same four of nine poses, and weights, as in the full version below.
	float s = ent ? GetPlayerYaw(ent) : 0.0f, t = ent ? GetPlayerPitch(ent) : 0.0f;
	int blend = 0;
	if (s > 127.0f) { s -= 127.0f; blend = 1; }
	if (t > 127.0f) { t -= 127.0f; blend += 3; }
	s *= 2.0f / 255.0f;
	t *= 2.0f / 255.0f;
	s = s < 0.0f ? 0.0f : s > 1.0f ? 1.0f : s;
	t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
	mstudioanim_t *aim[4] = { LookupAnimation(model, seq, blend), LookupAnimation(model, seq, blend + 1),
		LookupAnimation(model, seq, blend + 3), LookupAnimation(model, seq, blend + 4) };

	mstudioanim_t *walk = NULL;
	if (sequence < ANIM_FIRST_DEATH_SEQUENCE && sequence != ANIM_SWIM_1 && sequence != ANIM_SWIM_2)
	{
		int gait = ent ? GetPlayerGaitsequence(ent) : 0;
		if (gait < 0 || gait >= header->numseq)
			gait = 0;
		walk = StudioGetAnim(model, first + gait);
	}

	vec3_t turned = { angles[0], angles[1], angles[2] };
	if (ent && (ent->v.flags & (FL_CLIENT | FL_FAKECLIENT)))
	{
		turned[1] = UTIL_GetPlayerGaitYaw(ENTINDEX(ent));
		if (turned[1] < 0)
			turned[1] += 360.0f;
	}
	AngleMatrix(turned, *g_pRotationMatrix);
	for (int i = 0; i < 3; ++i)
		(*g_pRotationMatrix)[i][3] = origin[i];

	const czhitbones_t *known = CZ_HitBones(header);
	for (int i = 0; i < known->count; ++i)
	{
		const int b = known->bone[i];
		float q[4][4], pos[4][3], matrix[3][4];
		if (walk && known->legs[i])
		{
			StudioCalcBoneQuaterion(0, 0, &bones[b], &walk[b], adj, q[0]);
			StudioCalcBonePosition(0, 0, &bones[b], &walk[b], adj, pos[0]);
		}
		else
		{
			for (int k = 0; k < 4; ++k)
			{
				StudioCalcBoneQuaterion(whole, part, &bones[b], &aim[k][b], adj, q[k]);
				StudioCalcBonePosition(whole, part, &bones[b], &aim[k][b], adj, pos[k]);
			}
			float low[4], high[4];
			CZ_QuaternionSlerp(q[0], q[1], s, low);
			CZ_QuaternionSlerp(q[2], q[3], s, high);
			CZ_QuaternionSlerp(low, high, t, q[0]);
			CZ_BlendPos(pos[0], pos[1], s);
			CZ_BlendPos(pos[2], pos[3], s);
			CZ_BlendPos(pos[0], pos[2], t);
		}
		CZ_QuaternionMatrix(q[0], matrix);
		for (int k = 0; k < 3; ++k)
			matrix[k][3] = pos[0][k];
		ConcatTransforms(bones[b].parent == -1 ? *g_pRotationMatrix : (*g_pBoneTransform)[bones[b].parent], matrix, (*g_pBoneTransform)[b]);
	}
	return true;
}
