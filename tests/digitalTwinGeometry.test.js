import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDigitalTwinGeometry as validate } from '../src/services/digitalTwinGeometry.service.js';
test('image coordinates accept normalized points and closed polygons', () => {
  assert.deepEqual(validate({type:'Point',coordinates:[0.25,0.75]},'image_normalized'),{type:'Point',coordinates:[0.25,0.75]});
  const geometry={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};
  assert.deepEqual(validate(geometry,'image_normalized'),geometry);
});
test('WGS84 accepts longitude and latitude; never treats them as image pixels', () => {
  assert.doesNotThrow(()=>validate({type:'Point',coordinates:[50.2,26.4]},'wgs84'));
  assert.throws(()=>validate({type:'Point',coordinates:[50.2,26.4]},'image_normalized'));
  assert.throws(()=>validate({type:'Point',coordinates:[26.4,100]},'wgs84'));
});
test('rejects unsupported, nonnumeric, open and degenerate geometry', () => {
  for (const geometry of [
    {type:'Point',coordinates:['0.4',0.5]}, {type:'Point',coordinates:[NaN,0]},
    {type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,1]]]},
    {type:'Polygon',coordinates:[[[0,0],[0.5,0.5],[1,1],[0,0]]]},
    {type:'Polygon',coordinates:[]}, {type:'LineString',coordinates:[[0,0],[1,1]]}
  ]) assert.throws(()=>validate(geometry,'image_normalized'));
  assert.throws(()=>validate({type:'Point',coordinates:[0,0]},'unknown'));
});
test('rejects excessive geometry vertex count',()=>{
  const points=Array.from({length:5001},(_,i)=>[i%2,(i%3)/2]); points.push(points[0]);
  assert.throws(()=>validate({type:'Polygon',coordinates:[points]},'image_normalized'));
});
