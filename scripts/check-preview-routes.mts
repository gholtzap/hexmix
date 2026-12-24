import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {sitePreviews} from '../src/lib/previews.ts';
import {previewHref} from '../src/lib/preview-catalog.ts';
import {defaultDarkPalette,readPalette} from '../src/lib/palette.ts';

const base=process.env.APP_URL??'http://127.0.0.1:3000',output='artifacts/preview-routes';
const samples={avenlo:'products/website-qualifier',tervix:'forward-deployed',orvian:'blog',nuvexa:'products/quotes-and-tenders'};
const palettes={dark:defaultDarkPalette,light:{text:'#171717',background:'#ffffff',primary:'#171717',secondary:'#eeeeee',accent:'#626262'}};
const actions=[],errors=[];
await mkdir(output,{recursive:true});

const browser=await chromium.launch();
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.on('pageerror',error=>errors.push({url:page.url(),message:error.message}));
    for(const [theme,palette] of Object.entries(palettes)){
      for(const [id,preview] of Object.entries(sitePreviews)){
        await page.goto(base+previewHref('/'+preview.slug,palette,'Arial','Verdana'));
        await page.getByRole('button',{name:'Switch site: '+preview.name,exact:true}).waitFor();
        const homeFrame=page.frameLocator('iframe');
        if(id==='tervix')await homeFrame.locator('html[data-home-ready="true"]').waitFor();
        await homeFrame.locator('a[data-preview-path]').first().waitFor({state:'attached'});
        const links=await homeFrame.locator('a[data-preview-path][href]').evaluateAll(elements=>elements.map(element=>element.getAttribute('href')).filter(Boolean));
        assert(links.length>0,`${id} has no local links`);
        for(const href of links){
          const url=new URL(href,base);
          assert(url.pathname==='/'+preview.slug||url.pathname.startsWith('/'+preview.slug+'/'),href);
        }
        await page.goto(base+previewHref('/'+preview.slug+'/'+samples[id],palette,'Arial','Verdana'));
        assert.equal(new URL(page.url()).pathname,'/'+preview.slug+'/'+samples[id]);
        assert.deepEqual(readPalette(new URL(page.url()).search),palette);
        const frameUrl=await page.locator('iframe').getAttribute('src');
        assert.equal(new URL(frameUrl,base).pathname,`${preview.url}/${samples[id]}`);
        const frame=page.frameLocator('iframe');
        await frame.locator('html[data-contrast-ready="true"]').waitFor();
        const copy=await frame.locator('body').innerText();
        assert(copy.length>150,`${id} source page is empty`);
        await page.reload();
        await page.frameLocator('iframe').locator('html[data-contrast-ready="true"]').waitFor();
        actions.push(`${width} ${theme} ${id}: local links, source page, palette, reload`);
      }
    }
    await page.goto(base+'/dashboards/infra-dashboard/deployments?heading=Arial&body=Verdana');
    await page.frameLocator('iframe').getByRole('heading',{name:'Deployments',exact:true}).waitFor();
    const infra=page.frameLocator('iframe');
    if(width===390)await infra.locator('.vc-topbar-toggle').getByRole('button',{name:'Open sidebar',exact:true}).click();
    await infra.locator('.vc-sidebar-links').getByRole('button',{name:/^Logs/}).click();
    await page.waitForURL(url=>url.pathname==='/dashboards/infra-dashboard/logs');
    await page.goBack();
    await infra.getByRole('heading',{name:'Deployments',exact:true}).waitFor();
    await page.reload();
    await infra.getByRole('heading',{name:'Deployments',exact:true}).waitFor();
    await page.goto(base+'/dashboards/ai-chatbot');
    const chatbot=page.frameLocator('iframe');
    await chatbot.getByRole('radio',{name:'Work',exact:true}).waitFor();
    await chatbot.getByRole('radio',{name:'Work',exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/dashboards/ai-chatbot/work');
    await page.goBack();
    await chatbot.getByRole('heading',{name:'What’s on your mind today?',exact:true}).waitFor();
    await page.reload();
    await chatbot.getByRole('heading',{name:'What’s on your mind today?',exact:true}).waitFor();
    actions.push(`${width}: dashboard navigation, Back and reload`);
    await page.close();
  }
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
  await writeFile(`${output}/actions.json`,JSON.stringify({actions,errors},null,2));
}
console.log(`${actions.length} route/action groups passed.`);
// Browsers keep pictures and fonts, and reuse helper scripts only briefly. A missing file is an error, not a sample site page.
for(const [path,status,rule] of [
 ['/_astro/media-45b9c5e879e5d5.webp',200,'max-age=3600'],['/fonts/inter-latin.woff2',200,'max-age=3600'],['/dashboard-previews/workspace/assets/icons.svg',200,'max-age=3600'],
 ['/color-bridge.js',200,'max-age=0, stale-while-revalidate=600'],['/fonts/fonts.css',200,'max-age=0, stale-while-revalidate=600'],['/dashboard-previews/workspace/app.js',200,'max-age=0, stale-while-revalidate=600'],
 ['/missing.png',404,'no-store'],['/missing.js',404,'no-store'],['/_astro/missing.webp',404,'no-store'],['/assets/missing.svg',404,'no-store'],['/vendor/missing.js',404,'no-store'],['/dashboard-previews/workspace/assets/missing.svg',404,'no-store'],
] as const){
 const response=await fetch(base+path);
 if(response.status!==status||!(response.headers.get('cache-control')??'').includes(rule))throw new Error(`${path}: ${response.status} ${response.headers.get('cache-control')}`);
}
console.log('Browser caching rules passed.');

// Once a sample has settled, nothing may keep rewriting its links: two scripts correcting each other do so on every frame.
const linkBrowser=await chromium.launch();
try{
 await Promise.all(['avenlo','tervix','orvian','nuvexa'].map(async site=>{
  const page=await linkBrowser.newPage({viewport:{width:1440,height:900}}),unused:string[]=[];
  // Tervix's copied home page has no use for the React files of the site it came from.
  page.on('request',request=>{if(/\/tervix\/_next\/static\/chunks\/.*\.js/.test(request.url()))unused.push(request.url());});
  await page.goto(`${base}/${site}`);await page.locator('iframe[data-preview-ready=true]').waitFor();
  const frame=page.frames().find(item=>item.parentFrame())!;
  if(site==='nuvexa'){
   // Its opening motion is skipped while the page is covered, so its words are all there at once.
   const hidden=await page.frameLocator('iframe').locator('h1 span[style*="opacity"]').evaluateAll(words=>words.filter(word=>Number(getComputedStyle(word).opacity)<1).length);
   if(hidden)throw new Error(`nuvexa: ${hidden} words of the headline were still hidden when the page was shown`);
  }
  if(site==='tervix'){
   const fading=await frame.evaluate(()=>document.getAnimations().filter(animation=>animation instanceof CSSTransition&&animation.playState==='running').length);
   if(fading)throw new Error(`tervix: ${fading} transitions were still running when the page was shown`);
  }
  await page.waitForTimeout(3000);
  if(unused.length)throw new Error(`${site}: loaded ${unused.length} unused scripts`);
  const writes=await frame.evaluate(()=>new Promise<number>(done=>{let count=0;new MutationObserver(records=>{count+=records.length;}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['href']});setTimeout(()=>done(count),1000);}));
  if(writes)throw new Error(`${site}: links were rewritten ${writes} times in one second`);
 }));
 // A preview frame that React moves after it started loading is loaded a second time.
 await Promise.all(['avenlo/about','tervix/templates','orvian/terms','nuvexa/success-stories'].map(async path=>{
  const page=await linkBrowser.newPage({viewport:{width:1440,height:900}});let loads=0;
  page.on('request',request=>{if(new URL(request.url()).pathname===`/render/${path}`)loads++;});
  await page.goto(`${base}/${path}`);await page.locator('iframe[data-preview-ready=true]').waitFor();
  if(loads!==1)throw new Error(`${path}: loaded its preview ${loads} times`);
 }));
}finally{await linkBrowser.close();}
console.log('Links stay unchanged on settled pages, and subpages load once.');
