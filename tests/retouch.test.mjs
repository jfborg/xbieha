import test from 'node:test';
import assert from 'node:assert/strict';
import { healPixels, paintMask, cloneStroke, maskOverlay, strokeBounds, repair, readTile, writeTile, tileKeys, tileArea, workingSize, FULL_LIMIT, SMALL_LIMIT } from '../src/retouchPixels.ts';
import { inspectImageMetadata, verifyCleanExport, cleanImageExport } from '../src/imageMetadata.ts';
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

test('fresh PNG cleanup removes encoder metadata around image chunks without changing pixels, colour or alpha chunks', () => {
  const ihdr=pngChunk('IHDR',Array(13).fill(0)),icc=pngChunk('iCCP',[1,2,3]),alpha=pngChunk('tRNS',[0,128,255]);
  const image=pngChunk('IDAT',Buffer.from('Exif XMP c2pa: compressed pixel bytes stay exact'));
  const clean=png(ihdr,icc,alpha,image);
  const dirty=png(ihdr,pngChunk('eXIf',[1,2]),icc,pngChunk('iTXt',[3]),alpha,image,pngChunk('tEXt',[4]),pngChunk('zTXt',[5]),pngChunk('caBX',[6]),pngChunk('tIME',[7]));
  const before=new Uint8Array(dirty);
  assert.throws(()=>verifyCleanExport(dirty),/embedded metadata/);
  assert.deepEqual(cleanImageExport(dirty),clean);
  assert.deepEqual(dirty,before);
  assert.deepEqual(inspectImageMetadata(cleanImageExport(dirty)).labels,[]);
});
test('fresh JPEG cleanup removes EXIF, comments and application metadata but preserves ICC/JFIF/Adobe and scan bytes', () => {
  const colour=join(jpegApp(0xe0,Buffer.from('JFIF\0fictional density')),jpegApp(0xe2,Buffer.from('ICC_PROFILE\0fictional colour')),jpegApp(0xee,Buffer.from('Adobe')));
  const scan=join([255,218,0,2],Buffer.from('Exif is pixel data'),[255,0,0xe1,255,0xd0,13,255,255,0xd7,25,255,217]);
  const expected=join([255,216],colour,scan);
  const dirty=join([255,216],jpegApp(0xe1,Buffer.from('Exif\0\0fictional encoder data')),colour,jpegApp(0xe1,Buffer.from('XMP')),jpegApp(0xeb,[1]),jpegApp(0xed,[2]),jpegApp(0xfe,[3]),jpegApp(0xe0,Buffer.from('other')),jpegApp(0xe2,Buffer.from('other')),scan);
  const before=new Uint8Array(dirty);
  assert.throws(()=>verifyCleanExport(dirty),/embedded metadata/);
  assert.deepEqual(cleanImageExport(dirty),expected);
  assert.deepEqual(dirty,before);
  assert.deepEqual(inspectImageMetadata(expected).labels,[]);
});
test('JPEG cleanup reaches metadata between progressive scans without mistaking escaped bytes for markers', () => {
  const first=join([255,218,0,2,40,255,0,0xeb,41,255,0xd3,42]);
  const second=join([255,218,0,2,44,255,0,0xfe,45,255,217]);
  const dirty=join([255,216],first,jpegApp(0xeb,[1,2]),jpegApp(0xfe,Buffer.from('fictional comment')),second);
  assert.deepEqual(cleanImageExport(dirty),join([255,216],first,second));
});
test('clean exports remain byte-identical and are returned in independent buffers', () => {
  for(const input of [png(pngChunk('IDAT',[1,2,3])),join([255,216,255,218,0,2,10,20,255,217])]) {
    const cleaned=cleanImageExport(input);
    assert.deepEqual(cleaned,input);assert.notEqual(cleaned.buffer,input.buffer);
    assert.deepEqual(cleanImageExport(cleaned),cleaned);
  }
});
test('cleanup drops trailing non-image data and handles non-zero byte offsets', () => {
  for(const input of [png(pngChunk('IDAT',[1,2,3])),join([255,216,255,218,0,2,10,20,255,217])]) {
    const surrounded=join([12,34],input,Buffer.from('fictional trailing metadata'));
    assert.deepEqual(cleanImageExport(surrounded.subarray(2)),input);
  }
});
test('cleanup rejects unsupported or incomplete files instead of bypassing verification', () => {
  for(const input of [new Uint8Array([1,2,3]),join(Buffer.from('RIFF'),[4,0,0,0],Buffer.from('WEBP'))]) assert.throws(()=>cleanImageExport(input),/PNG or JPEG/);
  for(const input of [png(pngChunk('eXIf',[1])).subarray(0,15),join([255,216,255,225,0,50],[1]),join([255,216,255,218]),join([255,216,255,218,0,2,3,255]),join([255,216,255,218,0,2,4,5])]) assert.throws(()=>cleanImageExport(input),/Incomplete/);
  const invalid=png(pngChunk('IDAT',[1]));invalid[7]=0;assert.throws(()=>cleanImageExport(invalid),/Invalid PNG/);
});

test('partial brush redraws cover every changed pixel and match a full redraw', () => {
  const w=96,h=64;
  for(const [from,to,radius] of [[{x:20.4,y:18.7},{x:41.2,y:30.1},7.5],[{x:0,y:0},{x:3,y:63},9],[{x:95,y:63},{x:95,y:63},3]]) {
    const mask=new Uint8Array(w*h), area=strokeBounds(from,to,radius,w,h);
    paintMask(mask,w,h,from,to,radius);
    const image=photo(w,h), before=new Uint8ClampedArray(image.data);
    cloneStroke(image,{...image,data:before},from,to,{x:from.x>48?-10:10,y:from.y>32?-5:5},radius);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      if(x>=area.x&&y>=area.y&&x<area.x+area.width&&y<area.y+area.height) continue;
      const i=y*w+x; assert.equal(mask[i],0); assert.deepEqual(image.data.subarray(i*4,i*4+4),before.subarray(i*4,i*4+4));
    }
    const full=maskOverlay(mask,w,{x:0,y:0,width:w,height:h}), part=maskOverlay(mask,w,area);
    for(let y=0;y<area.height;y++) { const start=((area.y+y)*w+area.x)*4; assert.deepEqual(part.subarray(y*area.width*4,(y+1)*area.width*4),full.subarray(start,start+area.width*4)); }
  }
  assert.equal(strokeBounds({x:-50,y:-50},{x:-40,y:-40},5,w,h),null);
});

test('working size keeps full resolution within the budget and proportions beyond it', () => {
  assert.deepEqual(workingSize(8160,6120,FULL_LIMIT),{width:8160,height:6120});
  assert.deepEqual(workingSize(4032,3024,SMALL_LIMIT),{width:4032,height:3024});
  const phone=workingSize(8064,6048,SMALL_LIMIT);assert.ok(phone.width*phone.height<=SMALL_LIMIT&&phone.width>4700);assert.ok(Math.abs(phone.width/phone.height-4/3)<.001);
});
test('history squares cover the photo exactly once and restore pixels and selection', () => {
  const image=photo(600,300,(x,y)=>[x%256,y%256,(x*y)%256,255]),mask=Uint8Array.from({length:600*300},(_,i)=>i%7===0?1:0),keys=tileKeys({x:0,y:0,width:600,height:300},600);
  assert.equal(keys.reduce((sum,key)=>{const a=tileArea(key,600,300);return sum+a.width*a.height;},0),600*300);
  assert.deepEqual(tileKeys({x:250,y:250,width:10,height:10},600),[0,1,3,4]);
  const before=new Uint8ClampedArray(image.data),selected=new Uint8Array(mask),tiles=keys.map(key=>readTile(key,image,mask,{data:true,mask:true}));
  image.data.fill(9);mask.fill(0);tiles.forEach(tile=>writeTile(tile,image,mask));assert.deepEqual(image.data,before);assert.deepEqual(mask,selected);
});
test('cloning from held squares matches cloning from a full copy, including overlapping strokes', () => {
  const colour=(x,y)=>[(x*7+y*3)%256,(x*y)%256,(x+y*5)%256,(x*3+y)%97===0?0:255],width=600,height=400,full=photo(width,height,colour),live=photo(width,height,colour),source={...full,data:new Uint8ClampedArray(full.data)};
  const held=new Map(),path=[{x:300,y:200},{x:270,y:230},{x:240,y:250},{x:300,y:260},{x:310,y:150}],offset={x:-31,y:17},radius=24;
  for(let i=0;i<path.length;i++){const from=path[Math.max(0,i-1)],to=path[i];cloneStroke(full,source,from,to,offset,radius);
    for(const key of tileKeys(strokeBounds(from,to,radius,width,height),width))if(!held.has(key))held.set(key,readTile(key,live,new Uint8Array(0),{data:true}));cloneStroke(live,live,from,to,offset,radius,held);}
  assert.deepEqual(live.data,full.data);assert.notDeepEqual(live.data,source.data);held.forEach(tile=>writeTile(tile,live,new Uint8Array(0)));assert.deepEqual(live.data,source.data);
});
test('a reduced overlay never hides a leftover selected pixel', () => {
  const mask=new Uint8Array(100*50);mask[33*100+77]=1;const overlay=maskOverlay(mask,100,{x:0,y:0,width:100,height:50},4);
  assert.equal(overlay.length,25*13*4);assert.equal(overlay[(8*25+19)*4+3],155);assert.equal(overlay.filter((v,i)=>i%4===3&&v).length,1);
});
test('large photos are repaired at full size: marks filled, fine detail kept, other pixels exact', () => {
  // One-pixel stripes vanish in any reduced copy, so only full-size filling restores them.
  const width=3000,height=600,image=photo(width,height,(x,y)=>y%2?[40,90,140,255]:[200,170,60,255]),clean=new Uint8ClampedArray(image.data),mask=new Uint8Array(width*height);
  paintMask(mask,width,height,{x:1400,y:300},{x:1500,y:310},18);paintMask(mask,width,height,{x:0,y:0},{x:40,y:0},12);
  for(let i=0;i<mask.length;i++)if(mask[i])image.data.set([255,255,255,255],i*4);
  const result=repair(image,mask);let wrong=0,count=0;
  for(let i=0;i<mask.length;i++){const same=[0,1,2,3].every(c=>result[i*4+c]===clean[i*4+c]);if(mask[i]){count++;if(!same)wrong++;}else assert.ok(same);}
  assert.ok(wrong/count<.02,`${wrong} of ${count} differ`);
  assert.throws(()=>repair(image,new Uint8Array(width*height)),/Brush/);assert.throws(()=>repair(image,new Uint8Array(width*height).fill(1)),/smaller/);
});
test('photos up to the healing size are repaired exactly as before', () => {
  const image=photo(200,120,(x,y)=>[(x%8)*20,100+y%30,150,255]),mask=new Uint8Array(200*120);paintMask(mask,200,120,{x:90,y:50},{x:110,y:60},6);
  assert.deepEqual(repair(image,mask),healPixels(image,mask));
});
