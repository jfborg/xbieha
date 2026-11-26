import test from 'node:test';
import assert from 'node:assert/strict';
import { healPixels, paintMask, cloneStroke } from '../src/retouchPixels.ts';
import { inspectImageMetadata, verifyCleanExport } from '../src/imageMetadata.ts';
import { saveRetouchedFile } from '../src/retouchSave.ts';
const photo = (w = 96, h = 64, colour = (x, y) => [80 + x, 90 + y, 160, 255]) => ({ width:w, height:h, data: Uint8ClampedArray.from(Array.from({length:w*h}, (_, i)=>colour(i%w,Math.floor(i/w))).flat()) });

test('healing fills a central mark with opaque pixels, leaves unselected pixels exact and preserves input', () => {
  const image=photo(96,64,()=>[71,120,164,255]), original=new Uint8ClampedArray(image.data), mask=new Uint8Array(96*64);
  paintMask(mask,96,64,{x:45,y:30},{x:55,y:30},4);
  for(let i=0;i<mask.length;i++) if(mask[i]) image.data.set([255,255,255,0],i*4);
  const damaged=new Uint8ClampedArray(image.data), updates=[];
  const repaired=healPixels(image,mask,p=>updates.push(p));
  assert.deepEqual(repaired,original); assert.deepEqual(image.data,damaged); assert.equal(updates.at(-1),1); assert.ok(mask.some(Boolean));
});
test('edge and corner selections fill completely without wrapping to another row', () => {
  const image=photo(96,64,()=>[30,80,120,255]), mask=new Uint8Array(96*64);
  paintMask(mask,96,64,{x:0,y:0},{x:0,y:16},4);
  for(let i=0;i<mask.length;i++) if(mask[i]) image.data.set([250,0,250,255],i*4);
  const result=healPixels(image,mask);
  for(let i=0;i<mask.length;i++) assert.deepEqual([...result.subarray(i*4,i*4+4)],[30,80,120,255]);
});
test('repair samples matching texture rather than replacing a textured area with a flat colour', () => {
  const image=photo(96,64,(x)=>[(x%8)*20,100,150,255]), clean=new Uint8ClampedArray(image.data), mask=new Uint8Array(96*64);
  paintMask(mask,96,64,{x:48,y:20},{x:48,y:40},3);
  for(let i=0;i<mask.length;i++) if(mask[i]) image.data.set([255,255,255,255],i*4);
  const repaired=healPixels(image,mask), colours=new Set(); let error=0,count=0;
  for(let i=0;i<mask.length;i++) { if(mask[i]) {colours.add(repaired[i*4]); error+=Math.abs(repaired[i*4]-clean[i*4]); count++;} else assert.deepEqual(repaired.subarray(i*4,i*4+4),clean.subarray(i*4,i*4+4)); }
  assert.ok(colours.size>=4); assert.ok(error/count<25, `texture error ${error/count}`);
});
test('healing rejects empty, excessive and unsupported selections; transparent donors are excluded', () => {
  const image=photo(); assert.throws(()=>healPixels(image,new Uint8Array(1)),/size/);
  assert.throws(()=>healPixels(image,new Uint8Array(96*64)),/Brush/);
  assert.throws(()=>healPixels(image,new Uint8Array(96*64).fill(1)),/smaller/);
  const clear=photo(96,64,()=>[0,0,0,0]),mask=new Uint8Array(96*64);mask[100]=1;
  assert.throws(()=>healPixels(clear,mask),/opaque/);
});
test('painting has continuous strokes, clipping and reversible mask erasing', () => {
  const mask=new Uint8Array(80*40);paintMask(mask,80,40,{x:-3,y:20},{x:70,y:20},3);
  for(let x=0;x<70;x++) assert.equal(mask[20*80+x],1);
  paintMask(mask,80,40,{x:30,y:20},{x:35,y:20},4,true);assert.equal(mask[20*80+32],0);assert.equal(mask[20*80+15],1);
});
test('clone uses immutable source pixels, feathers boundaries and skips out-of-bounds/transparent donors', () => {
  const source=photo(),dest={...source,data:new Uint8ClampedArray(source.data)},before=new Uint8ClampedArray(dest.data);
  cloneStroke(dest,source,{x:40,y:30},{x:40,y:30},{x:-20,y:0},6);
  assert.deepEqual(dest.data.subarray((30*96+40)*4,(30*96+40)*4+4),source.data.subarray((30*96+20)*4,(30*96+20)*4+4));
  assert.deepEqual(dest.data.subarray(0,100),before.subarray(0,100));assert.deepEqual(source.data,before);
  const held=new Uint8ClampedArray(dest.data);cloneStroke(dest,source,{x:1,y:1},{x:1,y:1},{x:-100,y:-100},4);assert.deepEqual(dest.data,held);
});
const join=(...parts)=>new Uint8Array(Buffer.concat(parts.map(p=>Buffer.from(p))));
const pngChunk=(name,payload=[])=>{const h=Buffer.alloc(8);h.writeUInt32BE(payload.length);h.write(name,4);return join(h,payload,[0,0,0,0]);};
const png=(...chunks)=>join([137,80,78,71,13,10,26,10],...chunks,pngChunk('IEND'));
const jpegApp=(marker,payload)=>join([255,marker,0,payload.length+2],payload);

test('metadata inspector finds PNG EXIF, XMP and C2PA containers without interpreting arbitrary pixel strings', () => {
  const bytes=png(pngChunk('eXIf',[1]),pngChunk('iTXt',[2]),pngChunk('caBX',[3]));
  const report=inspectImageMetadata(bytes);assert.equal(report.supported,true);assert.equal(report.labels.length,3);assert.throws(()=>verifyCleanExport(bytes),/metadata/);
  const clean=png(pngChunk('IDAT',Buffer.from('Exif XMP c2pa')));assert.deepEqual(inspectImageMetadata(clean).labels,[]);assert.equal(verifyCleanExport(clean),clean);
});
test('metadata inspector finds JPEG EXIF / APP11 credentials and rejects truncated containers', () => {
  const bytes=join([255,216],jpegApp(0xe1,Buffer.from('Exif\0\0fictional GPS')),jpegApp(0xeb,[1,2,3]),[255,218]);
  assert.equal(inspectImageMetadata(bytes).labels.length,2);assert.throws(()=>verifyCleanExport(bytes),/metadata/);
  assert.throws(()=>inspectImageMetadata(join([255,216,255,225,0,40],[1,2])),/Incomplete/);
  assert.throws(()=>inspectImageMetadata(png(pngChunk('eXIf',[1,2])).subarray(0,12)),/Incomplete/);
  assert.equal(inspectImageMetadata(new Uint8Array([1,2,3])).supported,false);
});
test('WebP metadata detection recognises EXIF/XMP and keeps unsupported formats explicitly unverified', () => {
  const chunk=(name,payload)=>{const b=Buffer.alloc(8);b.write(name);b.writeUInt32LE(payload.length,4);return join(b,payload,payload.length%2?[0]:[]);};
  const body=join(Buffer.from('WEBP'),chunk('EXIF',[1,2]),chunk('XMP ',[4]));const header=Buffer.alloc(8);header.write('RIFF');header.writeUInt32LE(body.length,4);
  assert.equal(inspectImageMetadata(join(header,body)).labels.length,2);assert.throws(()=>verifyCleanExport(join(header,body)),/PNG or JPEG/);
});
test('image save opens the picker with correct format, writes exact bytes; cancellation never downloads', async () => {
  const file=new File(['fictional'],'صورة.png',{type:'image/png'});let request,written,closed=false;
  const result=await saveRetouchedFile(file,{showSaveFilePicker:async options=>{request=options;return{name:file.name,createWritable:async()=>({write:async f=>{written=f;},close:async()=>{closed=true;},abort:async()=>{}})};}},{});
  assert.equal(result.status,'saved');assert.equal(request.suggestedName,file.name);assert.deepEqual(request.types[0].accept,{'image/png':['.png']});assert.equal(written,file);assert.equal(closed,true);
  assert.equal((await saveRetouchedFile(file,{showSaveFilePicker:async()=>{throw new DOMException('cancel','AbortError');}},{})).status,'cancelled');
  assert.equal((await saveRetouchedFile(file,{},{})).status,'unavailable');
});
test('write failures abort a partial export and are reported', async () => {
  let aborted=false;await assert.rejects(saveRetouchedFile(new File(['x'],'x.jpg',{type:'image/jpeg'}),{showSaveFilePicker:async()=>({name:'x',createWritable:async()=>({write:async()=>{throw new Error('disk full');},close:async()=>{},abort:async()=>{aborted=true;}})})},{}),/disk full/);assert.equal(aborted,true);
});
