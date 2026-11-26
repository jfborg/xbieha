import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { reduceWatermark, measurePixelChange } from '../src/watermarkReduction.ts';

const fixtureDir = new URL('./fixtures/watermarks/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', fixtureDir), 'utf8'));
const fixture = name => ({width:256,height:256,data:new Uint8ClampedArray(readFileSync(new URL(`${name}.rgba`, fixtureDir)))});
// Independent decoder of the published dwtDct default carrier. Reference Python
// cross-check and licence are in tests/reference; this is not a vendor detector.
function decodeLegacy(image, length) {
  const {width,height,data} = image, scores = Array.from({length}, () => []);
  const u = Array.from({length:width*height}, (_,i) => {
    const p=i*4,y=.299*data[p]+.587*data[p+1]+.114*data[p+2];
    return Math.max(0,Math.min(255,Math.round((data[p+2]-y)*.492+128)));
  });
  let block=0;
  for(let y=0;y+7<height;y+=8)for(let x=0;x+7<width;x+=8){
    const ll=[];
    for(let j=0;j<8;j+=2)for(let i=0;i<8;i+=2){const p=(y+j)*width+x+i;ll.push((u[p]+u[p+1]+u[p+width]+u[p+width+1])/2);}
    const carrier=Math.max(...ll.slice(1));scores[block++%length].push(carrier%36>18?1:0);
  }
  return scores.map(s=>s.reduce((a,b)=>a+b,0)/s.length>127/255?1:0);
}
const expected=Array.from(Buffer.from(manifest.payload)).flatMap(byte=>Array.from({length:8},(_,i)=>(byte>>(7-i))&1));
const matches=bits=>bits.filter((bit,i)=>bit===expected[i]).length;

test('reference fixtures are immutable, and the positive control decodes before processing',()=>{
  for(const entry of manifest.fixtures)assert.equal(createHash('sha256').update(fixture(entry.name).data).digest('hex'),entry.sha256);
  assert.equal(matches(decodeLegacy(fixture('lake'),32)),32);
  assert.equal(createHash('sha256').update(readFileSync(new URL('./reference/invisible-watermark/maxDct.py',import.meta.url))).digest('hex'),manifest.reference_sha256);
});
test('targeted processing disrupts the independently encoded legacy payload while preserving image quality',()=>{
  const input=fixture('lake'),original=new Uint8ClampedArray(input.data);
  for(const seed of [1,7,1927,0xffffffff]){
    const {data,stats}=reduceWatermark(input,'targeted',seed);
    assert.ok(matches(decodeLegacy({...input,data},32))<=24,'legacy payload remains too recoverable');
    assert.ok(stats.psnr>38);assert.ok(stats.changedPercent>0&&stats.changedPercent<7);
  }
  assert.deepEqual(input.data,original,'processing must not mutate the source');
});
test('broader modes perform real pixel changes, retain dimensions and opaque edges',()=>{
  for(const mode of ['targeted','balanced','strong']){
    const input=fixture('coast'),progress=[];
    const result=reduceWatermark(input,mode,1927,value=>progress.push(value));
    assert.equal(result.data.length,input.data.length);
    assert.ok(result.stats.meanChange>0);assert.ok(result.stats.psnr>20);
    assert.equal(progress[0],0);assert.equal(progress.at(-1),1);assert.ok(progress.every((v,i)=>v>=0&&v<=1&&(!i||v>=progress[i-1])));
    for(let i=3;i<result.data.length;i+=4)assert.equal(result.data[i],255);
  }
});
test('small, odd-sized photos remain valid and processing is reproducible for a seed',()=>{
  const image={width:17,height:19,data:new Uint8ClampedArray(17*19*4).fill(128)};
  for(let i=3;i<image.data.length;i+=4)image.data[i]=255;
  for(const mode of ['targeted','balanced','strong'])assert.deepEqual(reduceWatermark(image,mode,0),reduceWatermark(image,mode,0));
  assert.notDeepEqual(reduceWatermark(fixture('lake'),'targeted',1).data,reduceWatermark(fixture('lake'),'targeted',2).data);
});
test('invalid inputs and transparency fail without changing the source',()=>{
  const input=fixture('lake');
  for(const bad of [{...input,width:NaN},{...input,width:4096},{...input,height:0},{...input,data:new Uint8ClampedArray(4)}])assert.throws(()=>reduceWatermark(bad,'targeted',1),/Choose a photo/);
  for(const seed of [-1,NaN,1.5,0x100000000])assert.throws(()=>reduceWatermark(input,'targeted',seed),/Invalid/);
  assert.throws(()=>reduceWatermark(input,'universal-ai-removal',1),/Invalid/);
  input.data[3]=254;const before=new Uint8ClampedArray(input.data);
  assert.throws(()=>reduceWatermark(input,'balanced',1),/opaque/);assert.deepEqual(input.data,before);
});
test('quality measurements describe pixel changes, including unchanged images',()=>{
  const a=new Uint8ClampedArray([0,0,0,255,100,100,100,255]);
  assert.deepEqual(measurePixelChange(a,a),{changedPercent:0,meanChange:0,psnr:null});
  const b=new Uint8ClampedArray(a);b[0]=6;
  const stats=measurePixelChange(a,b);assert.equal(stats.meanChange,1);assert.equal(stats.changedPercent,50);assert.ok(Number.isFinite(stats.psnr));
  assert.throws(()=>measurePixelChange(a,new Uint8ClampedArray(4)),/matching/);
});
