import {test,expect} from './fixtures';
import {mkdir} from 'node:fs/promises';
const evidence='test-results/evidence/screenshots';

test('accepted case: eight checks pass, split is conserved, one receipt, replay blocked',async({page})=>{
 await mkdir(evidence,{recursive:true});await page.setViewportSize({width:1440,height:1000});await page.goto('/');
 await expect(page.getByText('Not yet checked')).toBeVisible();
 await page.getByRole('button',{name:'Verify the work packet'}).click();
 await expect(page.getByText('All checks passed')).toBeVisible();
 await expect(page.locator('.checks .ok')).toHaveCount(8);
 await expect(page.getByText('8 of 8 checks passed')).toBeVisible();
 const split=page.locator('.split');
 await expect(split.locator('[data-value="16029000"]')).toBeVisible();
 await expect(split.locator('[data-value="17100000"]')).toBeVisible();
 await expect(split).toContainText('−₩171,000');
 await expect(split).toContainText('not an interest rate');
 await page.getByRole('button',{name:'Record assignment rehearsal'}).click();
 await expect(page.getByRole('heading',{name:/HW-MRO-/})).toBeVisible();
 await expect(page.getByText('No funds moved')).toBeVisible();
 await expect(page.locator('.timeline .badge-assigned')).toHaveCount(1);
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download receipt JSON'}).click();
 expect((await download).suggestedFilename()).toMatch(/^HW-MRO-[0-9A-F]{12}\.json$/);
 await page.getByRole('button',{name:'Verify again'}).click();
 await expect(page.getByText('Assignment blocked')).toBeVisible();
 await expect(page.locator('.checks .bad')).toContainText('Not previously assigned');
});

test('inflated amount, missing buyer consent and open defect each fail closed with the right reason',async({page})=>{
 await page.goto('/');
 for(const [name,reason] of [['Inflated holdback','Amount matches accepted work'],['Buyer consent missing','Buyer assignment consent'],['Open defect notice','No open defect notice']] as const){
  await page.getByRole('radio',{name:new RegExp(name)}).check();
  await page.getByRole('button',{name:'Verify the work packet'}).click();
  await expect(page.getByText('Assignment blocked')).toBeVisible();
  await expect(page.locator('.checks .bad')).toHaveCount(1);
  await expect(page.locator('.checks .bad')).toContainText(reason);
  await expect(page.getByRole('button',{name:'Record assignment rehearsal'})).toHaveCount(0);
  await expect(page.locator('.step-blocked')).toHaveCount(1);
 }
 await expect(page.locator('.timeline .badge-blocked')).toHaveCount(3);
});

test('keyboard alone can choose a case and verify it',async({page})=>{
 await page.goto('/');
 await page.getByRole('radio',{name:/Accepted work/}).focus();
 await page.keyboard.press('ArrowDown');
 await expect(page.getByRole('radio',{name:/Inflated holdback/})).toBeChecked();
 await page.getByRole('button',{name:'Verify the work packet'}).focus();
 await page.keyboard.press('Enter');
 await expect(page.getByText('Assignment blocked')).toBeVisible();
});

test('Korean switch translates the whole flow, persists, and narrow screens do not overflow',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/');
 await page.getByRole('button',{name:'한국어'}).click();
 await expect(page.locator('html')).toHaveAttribute('lang','ko');
 await expect(page.getByRole('heading',{name:/수리는 승인됐지만/})).toBeVisible();
 await page.getByRole('button',{name:'작업 패킷 검증'}).click();
 await expect(page.getByText('모든 검사 통과')).toBeVisible();
 await expect(page.locator('.checks')).toContainText('구매자 양도 동의');
 await expect(page.locator('.split')).toContainText('정액 매입 할인');
 await page.screenshot({path:`${evidence}/korean-mobile.png`,fullPage:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.setViewportSize({width:320,height:740});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.reload();
 await expect(page.locator('html')).toHaveAttribute('lang','ko');
 await expect(page.getByRole('button',{name:'한국어'})).toHaveAttribute('aria-pressed','true');
});

test('wallet-less anchor attempt explains recovery and records nothing on chain',async({page})=>{
 await page.goto('/');
 await page.getByRole('button',{name:'Verify the work packet'}).click();
 await page.getByRole('button',{name:'Record assignment rehearsal'}).click();
 await page.getByRole('button',{name:'Or anchor hash with your wallet'}).click();
 await expect(page.getByRole('status')).toContainText('Solana browser wallet is required');
 await expect(page.getByRole('link',{name:/explorer/})).toHaveCount(0);
});

test('on-chain registry panel explains an unreachable RPC and never claims registration',async({page})=>{
 await page.goto('/');
 await page.getByRole('button',{name:'Verify the work packet'}).click();
 await page.getByRole('button',{name:'Record assignment rehearsal'}).click();
 const panel=page.locator('.registry');
 await expect(panel).toContainText('Make the assignment one-time, on-chain.');
 await expect(panel).toContainText('Solana RPC unreachable');
 await expect(panel.getByRole('button',{name:/Register on Solana/})).toBeDisabled();
 await expect(page.locator('.registry-facts')).toHaveCount(0);
});

test('a hand-edited packet is judged on the registered keys: edits break signatures, bad JSON is explained',async({page})=>{
 await page.goto('/');
 await page.getByRole('radio',{name:/Edit a packet yourself/}).check();
 const editor=page.getByRole('textbox',{name:/Signed packet JSON/});
 await expect(editor).toHaveValue(/MRO-HB-2026-041/);
 await editor.fill((await editor.inputValue()).replace('"holdbackWon": 18000000','"holdbackWon": 17000000'));
 await page.getByRole('button',{name:'Verify the work packet'}).click();
 await expect(page.getByText('Assignment blocked')).toBeVisible();
 await expect(page.locator('.checks .bad')).toContainText(['Amount matches accepted work','Supplier signature']);
 await editor.fill('{not json');
 await page.getByRole('button',{name:/Verify/}).click();
 await expect(page.getByRole('alert')).toContainText('not a packet');
 await page.getByRole('button',{name:'Restore original'}).click();
 await page.getByRole('button',{name:/Verify/}).click();
 await expect(page.getByText('All checks passed')).toBeVisible();
});
