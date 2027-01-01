import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {expectUI} from 'lintapple/playwright';
import {checkPage} from 'lintapple';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {openSiteSwitcher} from './lib/studio-toolbar.mts';
const base=process.env.APP_URL || 'http://127.0.0.1:3419';
const phase=process.env.REVIEW_PHASE || 'after';
const output='artifacts/real-reviews/revisit-links/'+phase;
const policy=JSON.parse(await readFile('ui-policy.json','utf8'));
const results=[],reports=[];
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome'});
async function check(page,audit,width,theme) {
 const colors=theme==='light'?'0c0a09-ffffff-e98878-ffe291-a8655f':'ffffff-0c0a09-e98878-ffe291-a8655f';
 // Open Avenlo in this tab first. The gallery link must still apply the element colors it carries.
 await page.goto(base+'/avenlo?colors='+colors);await page.locator('iframe[data-preview-ready=true]').waitFor();
 const preview=await (await page.locator('iframe').elementHandle()).contentFrame();
 const selector=await preview.locator('h1').first().evaluate(element=>{
  const parts=[];
  while(element.tagName!=='BODY'){
   const siblings=[...element.parentElement.children].filter(item=>item.tagName===element.tagName);
   parts.unshift(element.tagName.toLowerCase()+':nth-of-type('+(siblings.indexOf(element)+1)+')');
   element=element.parentElement;
  }
  return 'body > '+parts.join(' > ');
 });
 const elements=[{path:'/avenlo',selector,property:'color',role:'accent'}];
 await page.goto(base+'/?colors='+colors+'&elements='+encodeURIComponent(JSON.stringify(elements)));await page.locator('[data-app-ready]').waitFor();
 const link=page.getByRole('link',{name:'Avenlo',exact:true});
 const href=await link.getAttribute('href');
 await link.click();await page.locator('iframe[data-preview-ready=true]').waitFor();
 await audit('preview');
 assert.deepEqual(JSON.parse(new URL(href,base).searchParams.get('elements')),elements);
 const current=await (await page.locator('iframe').elementHandle()).contentFrame();
 await current.waitForFunction(()=>{const heading=document.querySelector('h1');return heading&&getComputedStyle(heading).color==='rgb(168, 101, 95)';},null,{timeout:10000});
 if(width<1000)return;
 // A hover in the site menu prefetches Tervix. The prefetch must still serve that click, and must not answer a later gallery click with its own query.
 await openSiteSwitcher(page);const tervix=page.getByRole('menuitem',{name:'Tervix',exact:true});await tervix.hover();
 await page.waitForFunction(()=>[...document.querySelectorAll('script[type=speculationrules]')].some(rule=>rule.textContent.includes('/tervix?')));
 await page.waitForTimeout(1000);await tervix.click();await page.waitForURL(/\/tervix\?/);await page.locator('[data-app-ready]').waitFor();
 assert.equal(await page.evaluate(()=>(performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming&{deliveryType?:string}).deliveryType),'navigational-prefetch');
 await page.goto(base+'/?colors='+colors+'&heading=Arial&body=Verdana');await page.locator('[data-app-ready]').waitFor();
 await page.getByRole('link',{name:'Tervix',exact:true}).click();await page.waitForURL(/\/tervix\?/);await page.locator('iframe[data-preview-ready=true]').waitFor();
 const opened=new URL(page.url());
 assert.equal(opened.searchParams.get('heading'),'Arial');assert.equal(opened.searchParams.get('body'),'Verdana');

}
try {
 for(const width of [390,1440])for(const theme of ['light','dark'] as const) {
  const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const audit=async(state,target=page)=>{
   await page.mouse.move(1,1);
   await page.screenshot({path:output+'/'+width+'-'+theme+'-'+state+'.png'});
   const report=await checkPage(target,policy);
   const box=await target.locator('body').first().boundingBox().catch(()=>null);
   const viewport=page.viewportSize();
   const left=Math.max(0,box?.x??0),top=Math.max(0,box?.y??0);
   const right=Math.min(viewport.width,box?box.x+box.width:viewport.width),bottom=Math.min(viewport.height,box?box.y+box.height:viewport.height);
   const focus={x:100*left/viewport.width,y:100*top/viewport.height,width:100*Math.max(1,right-left)/viewport.width,height:100*Math.max(1,bottom-top)/viewport.height};
   reports.push({width,theme,state,focus,report});
   await expectUI(page,{attach:async(_,attachment)=>{await writeFile(output+'/'+width+'-'+theme+'-'+state+'-findings.json',String(attachment.body));}},policy);
   assert.equal(report.findings.length,0,JSON.stringify(report.findings));
  };
  try {await check(page,audit,width,theme);assert.deepEqual(errors,[]);results.push({width,theme,passed:true});}
  catch(error){results.push({width,theme,passed:false,error:error.message});await page.screenshot({path:output+'/'+width+'-'+theme+'-failure.png'});}
  finally {await context.close();await writeFile(output+'/report.json',JSON.stringify({results,reports},null,2));}
 }
} finally {await browser.close();}
console.log(JSON.stringify({results,uiFindings:reports.reduce((count,item)=>count+(item.report?.findings?.length??0),0)}));
assert(results.every(result=>result.passed),'Review check failed. See '+output+'/report.json');
