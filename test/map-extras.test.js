import test from 'node:test';
import assert from 'node:assert/strict';
import { emissionEstimate, minimapPoint, trainPosition } from '../client/map-extras.js';
import { BUILDINGS } from '../shared/config.js';

test('minimap uses the expanded world origin and clamps clicks at both edges', () => {
  const w={width:80,height:60,minX:-30,minY:-20};
  assert.deepEqual(minimapPoint(w,0,0),{x:-30,y:-20});
  assert.deepEqual(minimapPoint(w,.5,.5),{x:10,y:10});
  assert.deepEqual(minimapPoint(w,1.1,1),{x:49,y:39});
  assert.deepEqual(minimapPoint(w,-.1,.25),{x:-30,y:-5});
});

test('emission overlay reflects level, labor, construction and visible supply constraints', () => {
  const plant={type:'thermal',level:2};
  const sample={stock:{coal:10},efficiency:.5};
  assert.equal(emissionEstimate(sample,plant,BUILDINGS),5);
  assert.equal(emissionEstimate({},plant,BUILDINGS),10);
  assert.equal(emissionEstimate({stock:{coal:0}},plant,BUILDINGS),0);
  assert.equal(emissionEstimate({efficiency:0},plant,BUILDINGS),0);
  assert.equal(emissionEstimate(sample,{...plant,readyAt:123},BUILDINGS),0);
  assert.equal(emissionEstimate(sample,{...plant,type:'park'},BUILDINGS),0);
  assert.equal(emissionEstimate(sample,{...plant,type:'wind'},BUILDINGS),0);
  assert.equal(emissionEstimate(sample,{...plant,type:'blastFurnace'},BUILDINGS),0);
});

test('the locomotive follows each rail segment and never invents a passenger or freight service', () => {
  const rail={mode:'rail',status:'transit',path:[{x:-1,y:2},{x:0,y:2},{x:0,y:1}],departAt:20,arriveAt:100};
  assert.deepEqual(trainPosition(rail,0),{x:-1,y:2,angle:0});
  assert.deepEqual(trainPosition(rail,40),{x:-.5,y:2,angle:0});
  assert.deepEqual(trainPosition(rail,80),{x:0,y:1.5,angle:-Math.PI/2});
  assert.deepEqual(trainPosition(rail,120),{x:0,y:1,angle:-Math.PI/2});
  assert.equal(trainPosition({...rail,status:'arrived'},50),null);
  assert.equal(trainPosition({...rail,mode:'air'},50),null);
  assert.equal(trainPosition({...rail,path:[]},50),null);
});
