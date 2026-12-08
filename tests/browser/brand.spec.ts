import {test,expect} from './fixtures';
test('identity, fixture labelling and loopback status render',async({page})=>{
 await page.goto('/');
 await expect(page.locator('.topbar .mark')).toBeVisible();
 await expect(page.locator('.wordmark')).toHaveText('Hullwoven');
 await expect(page.getByText('Illustrative fixture')).toBeVisible();
 await expect(page.getByText('Solana localnet · demo data')).toBeVisible();
 await expect(page.locator('.ticket')).toContainText('WO-BSN-2026-014');
 const favicon=await page.request.get('/favicon.svg');expect(favicon.ok()).toBe(true);
});
test('server failure shows a recoverable error instead of a blank desk',async({page})=>{
 let fail=true;await page.route('**/api/claim-desk',route=>fail?route.fulfill({status:500,body:'{}'}):route.continue());
 await page.goto('/');
 await expect(page.getByRole('alert')).toContainText('could not load');
 fail=false;await page.getByRole('button',{name:'Retry'}).click();
 await expect(page.locator('.ticket')).toContainText('WO-BSN-2026-014');
});
