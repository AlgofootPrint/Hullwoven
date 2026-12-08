import {test,expect} from './fixtures';
import {readFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';

test('recorded walkthrough contains distinct, decodable UI states @media',async({page})=>{
 const path='test-results/evidence/demo/hullwoven-walkthrough.webm';const age=Date.now()-(await stat(path)).mtimeMs;expect(age,'walkthrough video is stale; rerun --demo').toBeLessThan(6*3600_000);const video=await readFile(path);expect(video.byteLength).toBeGreaterThan(100_000);
 await page.setContent('<video id="walk" muted playsinline controls style="width:100%;height:90vh;object-fit:contain"></video>');
 const b64=video.toString('base64');await page.evaluate(data=>{const el=document.querySelector('video')!;const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));el.src=URL.createObjectURL(new Blob([bytes],{type:'video/webm'}));},b64);
 const duration=await page.locator('video').evaluate(async(el:HTMLVideoElement)=>{await new Promise<void>(resolve=>{el.onloadedmetadata=()=>resolve();setTimeout(resolve,10000)});return el.duration;});expect(duration).toBeGreaterThan(8);
 const hashes=new Set<string>();for(const time of [1,3,5,7,9,Math.max(1,duration-1)]){const png=await page.locator('video').evaluate(async(el:HTMLVideoElement,t)=>{el.currentTime=Math.min(t,el.duration-.1);await new Promise<void>(resolve=>{el.onseeked=()=>resolve();setTimeout(resolve,2000)});return true;},time);expect(png).toBe(true);const frame=await page.locator('video').screenshot();hashes.add(createHash('sha256').update(frame).digest('hex'));}
 expect(hashes.size).toBeGreaterThan(3);
});
