import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseNm,findCollisions} from '../tools/audit-symbols.mjs';
test('Engine pointer colliding with server cvar is blocked',()=>{const c=findCollisions([parseNm('engine.o:00000000 00000004 B teamplay','engine'),parseNm('server.a:game.o:00000000 00000014 D teamplay','server')]);assert.equal(c.length,1);assert.equal(c[0].sizeMismatch,true);assert.equal(c[0].name,'teamplay');});
test('Same-sized strong data and code collisions also require review',()=>{const c=findCollisions([parseNm('engine.o:00000000 00000004 B shared\nengine.o:00000010 00000004 T helper','engine'),parseNm('client.a:c.o:00000000 00000004 B shared\nclient.a:c.o:00000010 00000004 T helper','client')]);assert.equal(c.length,2);assert.equal(c.every(s=>!s.sizeMismatch),true);});
test('Local and weak symbols are ignored; unknown input fails closed',()=>{assert.deepEqual(parseNm('e.o:00000000 00000004 b local\ne.o:00000004 00000004 W weak','engine'),[]);assert.throws(()=>parseNm('garbage','engine'),/Unrecognized/);assert.equal(findCollisions([parseNm('e.o:00000000 00000004 B unique','engine')]).length,0);});

test('GNU nm unsized local mapping symbols are accepted; strong unknown-size duplicates are still reported',()=>{assert.deepEqual(parseNm('e.o:00000000 t $a','engine'),[]);const c=findCollisions([parseNm('e.o:00000000 T entry','engine'),parseNm('c.a:x.o:00000000 00000004 T entry','client')]);assert.equal(c.length,1);assert.equal(c[0].definitions[0].size,null);});
