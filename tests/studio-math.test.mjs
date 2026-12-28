// The fast skeleton math must match the double-precision originals it replaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Run the C header in JavaScript with every operation rounded to float.
const f = Math.fround;
const source = fs.readFileSync(path.join('native', 'cstrike', 'cz_studio_math.h'), 'utf8');
const constant = pattern => Number(source.match(pattern)[1]);

function sinCos(x) {
  const n = Math.trunc(f(f(x * 0.636619772) + (x < 0 ? -0.5 : 0.5)));
  const r = f(f(x - f(n * f(constant(/n \* (1\.57\d+)f/)))) - f(n * f(constant(/n \* (1\.08\d+e-5)f/))));
  const z = f(r * r);
  const s = f(r + f(f(r * z) * f(-1.6666654611e-1 + f(z * f(8.3321608736e-3 - f(z * 1.9515295891e-4))))));
  const c = f(f(1 - f(0.5 * z)) + f(f(z * z) * f(4.1666645683e-2 + f(z * f(-1.3887316255e-3 + f(z * 2.4433157118e-5))))));
  return [[s, c], [c, -s], [-s, -c], [-c, s]][n & 3];
}
const list = name => source.match(new RegExp(`${name}\\[8\\] = \\{([^}]+)\\}`))[1].split(',')
  .map(v => f(Function(`return ${v.replaceAll('f', '')}`)()));
const u = list('u'), v = list('v');
function weight(t, xm1, terms) {
  let sum = 1;
  for (let i = terms - 1; i >= 0; --i) sum = f(1 + f(f(f(f(u[i] * f(t * t)) - v[i]) * xm1) * sum));
  return f(t * sum);
}

test('sine and cosine stay within 2e-6 over the range animations use', () => {
  let worst = 0;
  for (let i = -20000; i <= 20000; ++i) {
    const x = f(i * 0.001), [s, c] = sinCos(x);
    worst = Math.max(worst, Math.abs(s - Math.sin(x)), Math.abs(c - Math.cos(x)));
  }
  assert.ok(worst < 2e-6, `worst error ${worst}`);
});

test('blend weights match sin(ta)/sin(a) up to a right angle', () => {
  let worst = 0;
  for (let a = 0.001; a <= Math.PI / 2; a += 0.0007) for (let t = 0; t <= 1; t += 0.05) {
    const xm1 = f(Math.cos(a) - 1), terms = xm1 > -0.01 ? 3 : xm1 > -0.1 ? 5 : 8;
    const used = xm1 < -0.00005 ? weight(f(t), xm1, terms) : t;
    worst = Math.max(worst, Math.abs(used - Math.sin(t * a) / Math.sin(a)));
  }
  assert.ok(worst < 5e-5, `worst error ${worst}`);
});

test('the source keeps the same term counts as this test', () => {
  assert.match(source, /xm1 < -0\.00005f/);
  assert.match(source, /xm1 > -0\.01f \? 3 : xm1 > -0\.1f \? 5 : 8/);
});
