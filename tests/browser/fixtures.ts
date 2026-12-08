import {test as base,expect} from '@playwright/test';

export const test=base.extend({
  page:async({page,request},use)=>{
    const desk=await request.get('/api/claim-desk');
    if(!desk.ok())throw new Error('Browser test fixture could not load the isolated demo desk.');
    const {token}=await desk.json();
    const reset=await request.post('/api/test/reset',{headers:{'content-type':'application/json','x-hw-session':token},data:{}});
    if(!reset.ok())throw new Error('Browser test database reset is unavailable.');
    await use(page);
  }
});

export {expect};
