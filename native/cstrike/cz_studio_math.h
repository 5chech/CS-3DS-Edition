#ifndef CZ_STUDIO_MATH_H
#define CZ_STUDIO_MATH_H
/* Single-precision skeleton math shared by the client and the game server.
   tests/studio-math.test.mjs compares it with the double-precision originals. */

static inline void CZ_SinCos(float x, float *sine, float *cosine)
{
	const float turns = x * 0.636619772f;
	const int n = (int)(turns + (turns < 0 ? -0.5f : 0.5f));
	const float r = (x - n * 1.5707855225f) - n * 1.0804334124e-5f;
	const float z = r * r;
	const float s = r + r * z * (-1.6666654611e-1f + z * (8.3321608736e-3f - z * 1.9515295891e-4f));
	const float c = 1.0f - 0.5f * z + z * z * (4.1666645683e-2f + z * (-1.3887316255e-3f + z * 2.4433157118e-5f));
	switch (n & 3)
	{
	case 0: *sine = s; *cosine = c; break;
	case 1: *sine = c; *cosine = -s; break;
	case 2: *sine = -s; *cosine = -c; break;
	default: *sine = -c; *cosine = s; break;
	}
}

/* Angles are roll, pitch, yaw in radians, as stored in studio animations. */
static inline void CZ_AngleQuaternion(const float *angles, float *q)
{
	float sr, cr, sp, cp, sy, cy;
	CZ_SinCos(angles[2] * 0.5f, &sy, &cy);
	CZ_SinCos(angles[1] * 0.5f, &sp, &cp);
	CZ_SinCos(angles[0] * 0.5f, &sr, &cr);
	const float srcp = sr * cp, crsp = cr * sp, crcp = cr * cp, srsp = sr * sp;
	q[0] = srcp * cy - crsp * sy;
	q[1] = crsp * cy + srcp * sy;
	q[2] = crcp * sy - srsp * cy;
	q[3] = crcp * cy + srsp * sy;
}

/* sin(t*a)/sin(a) as a series in cos(a)-1. Eberly, "A Fast and Accurate
   Algorithm for Computing SLERP". No division, acos or sin. */
static inline float CZ_SlerpWeight(float t, float xm1, int terms)
{
	static const float u[8] = { 1.0f/3, 1.0f/10, 1.0f/21, 1.0f/36, 1.0f/55, 1.0f/78, 1.0f/105, 1.85298109240830f/136 };
	static const float v[8] = { 1.0f/3, 2.0f/5, 3.0f/7, 4.0f/9, 5.0f/11, 6.0f/13, 7.0f/15, 1.85298109240830f*8/17 };
	const float tt = t * t;
	float sum = 1.0f;
	for (int i = terms - 1; i >= 0; --i)
		sum = 1.0f + (u[i] * tt - v[i]) * xm1 * sum;
	return t * sum;
}

/* q may be negated, as in the original, to take the short way round. */
static inline void CZ_QuaternionSlerp(const float *p, float *q, float t, float *out)
{
	float cosom = p[0]*q[0] + p[1]*q[1] + p[2]*q[2] + p[3]*q[3];
	if (cosom < 0.0f)
	{
		cosom = -cosom;
		q[0] = -q[0]; q[1] = -q[1]; q[2] = -q[2]; q[3] = -q[3];
	}
	const float xm1 = cosom < 1.0f ? cosom - 1.0f : 0.0f;
	float a = 1.0f - t, b = t;
	/* Between two animation frames most bones turn by less than a degree. */
	if (xm1 < -0.00005f)
	{
		const int terms = xm1 > -0.01f ? 3 : xm1 > -0.1f ? 5 : 8;
		a = CZ_SlerpWeight(1.0f - t, xm1, terms);
		b = CZ_SlerpWeight(t, xm1, terms);
	}
	out[0] = a * p[0] + b * q[0];
	out[1] = a * p[1] + b * q[1];
	out[2] = a * p[2] + b * q[2];
	out[3] = a * p[3] + b * q[3];
}

static inline void CZ_QuaternionMatrix(const float *q, float (*m)[4])
{
	const float x2 = q[0] + q[0], y2 = q[1] + q[1], z2 = q[2] + q[2];
	const float xx = q[0] * x2, yy = q[1] * y2, zz = q[2] * z2;
	const float xy = q[0] * y2, xz = q[0] * z2, yz = q[1] * z2;
	const float wx = q[3] * x2, wy = q[3] * y2, wz = q[3] * z2;
	m[0][0] = 1.0f - yy - zz; m[0][1] = xy - wz;        m[0][2] = xz + wy;
	m[1][0] = xy + wz;        m[1][1] = 1.0f - xx - zz; m[1][2] = yz - wx;
	m[2][0] = xz - wy;        m[2][1] = yz + wx;        m[2][2] = 1.0f - xx - yy;
}

#endif
