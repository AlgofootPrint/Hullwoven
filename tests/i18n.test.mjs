import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {copy,tr} from '../src/copy.ts';
test('every copy entry has non-empty English and Korean text with matching placeholders',()=>{for(const [key,{en,ko}] of Object.entries(copy)){assert.ok(en.trim()&&ko.trim(),key);const ph=s=>(s.match(/\{\w+\}/g)||[]).sort().join();assert.equal(ph(en),ph(ko),`placeholders differ: ${key}`);assert.match(ko,/[가-힣]/,`Korean text expected: ${key}`);}});
test('interpolation fills both languages',()=>{assert.equal(tr('decision.count','en',{n:3,t:8}),'3 of 8 checks passed');assert.equal(tr('decision.count','ko',{n:3,t:8}),'검사 8개 중 3개 통과');});
test('UI source has no hard-coded English sentences outside the copy table',()=>{const src=['src/ClaimApp.tsx','src/Registry.tsx'].map(f=>readFileSync(f,'utf8')).join(' ');const jsxText=[...src.matchAll(/>([^<>{}]+)</g)].map(m=>m[1].trim()).filter(s=>/[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(s));assert.deepEqual(jsxText,[]);});
test('every check id the server can return has a translated label',async()=>{const {createClaimFixtures,evaluateClaim}=await import('../server/claim-core.mjs');const {packets,trust}=createClaimFixtures();for(const c of evaluateClaim(packets[0],trust).checks){assert.ok(copy[`check.${c.id}`],c.id);assert.ok(copy[`check.${c.id}.pass`]&&copy[`check.${c.id}.fail`],c.id);}});
