import { paintMask } from '../src/retouchPixels.ts';
import { inspectImageMetadata, verifyCleanExport, cleanImageExport } from '../src/imageMetadata.ts';
const result = document.querySelector('#result')!;
document.querySelector('#run')!.addEventListener('click', async () => {
  try {
    const c=document.createElement('canvas');c.width=256;c.height=192;const ctx=c.getContext('2d')!;
    ctx.fillStyle='#8cbea0';ctx.fillRect(0,0,256,192);ctx.fillStyle='#fff';ctx.font='bold 24px sans-serif';ctx.fillText('TEST',75,100);
    document.querySelector('#canvases')!.replaceChildren(c);const original=ctx.getImageData(0,0,256,192),mask=new Uint8Array(256*192);
    paintMask(mask,256,192,{x:78,y:92},{x:135,y:92},16);result.textContent='Running worker…';
    const repaired=await new Promise<Uint8ClampedArray>((resolve,reject)=>{
      const task=new Worker(new URL('../src/retouch.worker.ts',import.meta.url),{type:'module'}),timeout=setTimeout(()=>{task.terminate();reject(new Error('Worker timed out'));},15000);
      task.onmessage=e=>{if(e.data.error||e.data.data){clearTimeout(timeout);task.terminate();e.data.error?reject(new Error(e.data.error)):resolve(e.data.data);}};
      task.onerror=()=>{clearTimeout(timeout);task.terminate();reject(new Error('Worker failed'));};task.postMessage({width:256,height:192,data:original.data,mask});
    });
    let filled=0;for(let i=0;i<mask.length;i++){if(mask[i]){if(repaired[i*4+3]!==255)throw new Error('Transparent hole');filled++;}else for(let k=0;k<4;k++)if(repaired[i*4+k]!==original.data[i*4+k])throw new Error('Unselected pixel changed');}
    const after=document.createElement('canvas');after.width=256;after.height=192;after.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(repaired),256,192),0,0);document.querySelector('#canvases')!.append(after);
    const messages=[`PASS: worker filled ${filled} pixels; outside selection unchanged; no holes.`];
    for(const type of ['image/png','image/jpeg']){
      const blob=await new Promise<Blob>((resolve,reject)=>after.toBlob(b=>b?resolve(b):reject(new Error('Export failed')),type,.96));
      const encoded=new Uint8Array(await blob.arrayBuffer()),before=inspectImageMetadata(encoded);
      const bytes=cleanImageExport(encoded);verifyCleanExport(bytes);const cleaned=new Blob([bytes],{type});
      const decoded=await createImageBitmap(cleaned),raw=await createImageBitmap(blob);
      if(decoded.width!==256||decoded.height!==192)throw new Error('Incorrect dimensions');
      const check=document.createElement('canvas');check.width=256;check.height=192;const context=check.getContext('2d')!;
      context.drawImage(raw,0,0);const prior=context.getImageData(0,0,256,192).data;
      context.clearRect(0,0,256,192);context.drawImage(decoded,0,0);const next=context.getImageData(0,0,256,192).data;
      if(!prior.every((v,i)=>v===next[i]))throw new Error('Cleanup changed decoded pixels');
      decoded.close();raw.close();
      messages.push(`PASS: ${type}, ${cleaned.size} bytes, decodes 256×192, pixels unchanged, ${inspectImageMetadata(bytes).labels.length} metadata containers. Encoder added: ${before.labels.join(', ')||'none'}.`);
      result.textContent=messages.join('\n');
    }
    const cancelled=new Worker(new URL('../src/retouch.worker.ts',import.meta.url),{type:'module'});let delivered=false;cancelled.onmessage=()=>{delivered=true;};cancelled.postMessage({width:256,height:192,data:original.data,mask});cancelled.terminate();await new Promise(r=>setTimeout(r,150));if(delivered)throw new Error('Cancelled worker delivered output');messages.push('PASS: cancellation delivers no partial result.');
    for(const mode of ['targeted','balanced','strong']){
      const processed=await new Promise<{data:Uint8ClampedArray;stats:{meanChange:number}}>((resolve,reject)=>{
        const task=new Worker(new URL('../src/watermarkReduction.worker.ts',import.meta.url),{type:'module'}),timeout=setTimeout(()=>{task.terminate();reject(new Error('Reduction worker timed out'));},15000);
        task.onmessage=e=>{if(e.data.error||e.data.data){clearTimeout(timeout);task.terminate();e.data.error?reject(new Error(e.data.error)):resolve(e.data);}};
        task.onerror=()=>{clearTimeout(timeout);task.terminate();reject(new Error('Reduction worker failed'));};task.postMessage({width:256,height:192,data:original.data,mode,seed:1927});
      });
      if(processed.data.length!==original.data.length||!(processed.stats.meanChange>0))throw new Error('Reduction produced no changed image');
      for(let i=3;i<processed.data.length;i+=4)if(processed.data[i]!==255)throw new Error('Reduction created a transparent hole');
      messages.push(`PASS: ${mode} reduction worker returned a changed, opaque 256×192 image. Removal is not inferred.`);
    }
    const stopped=new Worker(new URL('../src/watermarkReduction.worker.ts',import.meta.url),{type:'module'});let reduced=false;stopped.onmessage=()=>{reduced=true;};stopped.postMessage({width:256,height:192,data:original.data,mode:'strong',seed:1927});stopped.terminate();await new Promise(r=>setTimeout(r,150));if(reduced)throw new Error('Cancelled reduction delivered output');messages.push('PASS: reduction cancellation delivers no partial result.');
    result.textContent=messages.join('\n');
  }catch(error){result.textContent=`FAIL: ${error instanceof Error?error.message:String(error)}`;}
});
