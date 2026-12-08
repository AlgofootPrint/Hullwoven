import {test,expect} from './fixtures';
import AxeBuilder from '@axe-core/playwright';
const tags=['wcag2a','wcag2aa','wcag21aa','wcag22aa'];
for(const locale of ['en','ko'] as const)test(`WCAG AA: idle, passed, blocked and receipt states (${locale})`,async({page})=>{
 test.setTimeout(120_000);
 await page.addInitScript(l=>localStorage.setItem('hullwoven.locale',l),locale);
 const scan=async()=>{for(const size of [{width:1440,height:1000},{width:390,height:844}]){await page.setViewportSize(size);await page.waitForTimeout(150);const r=await new AxeBuilder({page}).withTags(tags).analyze();expect(r.violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target.join(' ')).join(', ')}`)).toEqual([]);}};
 await page.goto('/');await expect(page.locator('.ticket-vessel')).toBeVisible();await scan();
 const verify=locale==='ko'?'작업 패킷 검증':'Verify the work packet';
 await page.getByRole('radio').nth(3).check();await page.getByRole('button',{name:verify}).click();await expect(page.locator('.decision-block')).toBeVisible();await page.waitForTimeout(700);await scan();
 await page.getByRole('radio').nth(0).check();await page.getByRole('button',{name:verify}).click();await expect(page.locator('.split')).toBeVisible();await page.waitForTimeout(1100);await scan();
 await page.getByRole('button',{name:locale==='ko'?'양도 시뮬레이션 기록':'Record assignment rehearsal'}).click();await expect(page.locator('.receipt')).toBeVisible();await page.waitForTimeout(900);await scan();
});
test('reduced motion: content is final immediately',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto('/');
 await page.getByRole('button',{name:'Verify the work packet'}).click();
 await expect(page.locator('.split [aria-hidden="true"]').first()).toHaveText('₩18,000,000');
});
