import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReportCache } from '../report-cache.js';
import { reportCacheSettings } from '../config/report-cache.js';

test('daily cache, restart persistence, periods, refresh, failure and timezone rollover', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'report-cache-'));
  try {
    let calls = 0, fail = false;
    let clock = new Date('2026-11-26T21:59:00Z'); // 23:59 Bucharest
    const settings = () => ({ enabled: true, timeZone: 'Europe/Bucharest' });
    const loader = async period => {
      calls++;
      if (fail) throw new Error('source unavailable');
      return { source: 'test', period, fetched_at: clock.toISOString(), row_count: 1, rows: [{call:calls}] };
    };
    const options = { directory, settings, now:()=>clock };
    let read = createReportCache(loader, options);
    const period = {from:'2026-11-01',to:'2026-11-25'};
    const first = await read(period);
    assert.equal(first.cache.hit, false);
    assert.equal((await read(period)).cache.hit,true);
    assert.equal(calls,1);
    read=createReportCache(loader,options);
    assert.equal((await read(period)).fetched_at,first.fetched_at);
    assert.equal(calls,1);
    await read({...period,from:'2026-11-02'});assert.equal(calls,2);
    const refreshed=await read(period,{refresh:true});assert.equal(calls,3);
    assert.equal(refreshed.rows[0].call,3);
    fail=true;await assert.rejects(read(period,{refresh:true}));
    assert.equal((await read(period)).rows[0].call,3); // failed refresh kept valid disk cache
    fail=false;clock=new Date('2026-11-26T22:01:00Z');
    assert.equal((await read(period)).cache.hit,false);
    assert.equal(calls,5);
    assert.equal((await read(period)).cache.day,'2026-11-27');
    const uncached=createReportCache(loader,{...options,settings:()=>({enabled:false,timeZone:'Europe/Bucharest'})});
    await uncached(period);await uncached(period);assert.equal(calls,7);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('concurrent requests share a single load',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'report-cache-'));
 try {
  let calls=0,release;
  const wait=new Promise(resolve=>{release=resolve});
  const loader=async period=>{calls++;await wait;return {source:'test',period,fetched_at:new Date().toISOString(),row_count:0,rows:[]}};
  const read=createReportCache(loader,{directory});const period={from:'2026-11-01',to:'2026-11-25'};
  const a=read(period,{refresh:true}),b=read(period,{refresh:true});
  release();await Promise.all([a,b]);assert.equal(calls,1);
 }finally{await rm(directory,{recursive:true,force:true});}
});
test('settings validate overrides',()=>{
 assert.equal(reportCacheSettings({}).enabled,true);
 assert.equal(reportCacheSettings({BIGQUERY_CACHE_ENABLED:'false'}).enabled,false);
 assert.throws(()=>reportCacheSettings({BIGQUERY_CACHE_ENABLED:'yes'}));
 assert.throws(()=>reportCacheSettings({BIGQUERY_CACHE_TIMEZONE:'invalid/zone'}));
});
