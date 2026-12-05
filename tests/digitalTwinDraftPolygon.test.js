import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDraftPolygon as validate } from '../src/services/digitalTwinDraftPolygon.service.js';
test('closes a valid polygon',()=>assert.deepEqual(validate([[0,0],[1,0],[1,1]]).coordinates,[[[0,0],[1,0],[1,1],[0,0]]]));
test('rejects invalid and self-intersecting draft geometry',()=>{
 for(const vertices of [[[0,0],[1,1],[0,1],[1,0]],[[0,0],[1,0],[.5,0],[1,1]],[[0,0],[1,0],[1,0],[0,1]],[[0,0],[1,0],[.5,0]],[[0,0],[2,0],[0,1]],[[0,0],[.00000001,0],[0,1]]]) assert.throws(()=>validate(vertices));
});
