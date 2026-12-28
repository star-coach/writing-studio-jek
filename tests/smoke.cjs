/* Node 18+ with Playwright installed. Mock Firebase/API only; never touches real data. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const mock=`(() => {
let user=null, authListeners=[], listeners=[], data={};
const snap=val=>({val:()=>JSON.parse(JSON.stringify(val??null))});
const send=()=>listeners.forEach(f=>f(snap(data)));
const ref=name=>({
get:async()=>snap(name==='posts'?data:data[name.split('/')[1]]),
on:(event,callback)=>{listeners.push(callback);callback(snap(data))},
off:()=>{listeners=[]},
transaction:async updater=>{let id=name.split('/')[1];let v=updater(data[id]||null);if(v===undefined)return {committed:false,snapshot:snap(data[id])};data[id]=v;send();return {committed:true,snapshot:snap(v)}}
});
const auth=()=>({setPersistence:async()=>{},onAuthStateChanged:f=>{authListeners.push(f);f(user)},signInWithEmailAndPassword:async()=>{user={uid:'owner-test',getIdToken:async()=> 'mock-token'};authListeners.forEach(f=>f(user))},signOut:async()=>{user=null;authListeners.forEach(f=>f(user))}});
auth.Auth={Persistence:{SESSION:'SESSION'}};
window.firebase={initializeApp:()=>{},auth,database:()=>({ref})};
window.mockFirebase={data,mutate:(id,fields)=>{data[id]={...data[id],...fields};send()}};
})();`;
(async()=>{
const server=http.createServer((req,res)=>{let file=path.resolve('public',new URL(req.url,'http://localhost').pathname==='/'?'index.html':new URL(req.url,'http://localhost').pathname.slice(1));if(!file.startsWith(path.resolve('public')+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':'text/css');res.end(fs.readFileSync(file));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try {
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--single-process']});
 let page=await browser.newPage({viewport:{width:1400,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://www.gstatic.com/firebasejs/**',r=>r.fulfill({body:r.request().url().includes('firebase-app-compat')?mock:'',contentType:'application/javascript'}));
 await page.route('https://fonts.googleapis.com/**',r=>r.abort());
 await page.route('https://fonts.gstatic.com/**',r=>r.abort());
 await page.route('**/api/session',r=>r.fulfill({json:{authenticated:true}}));
 let aiCalls=0;await page.route('**/api/claude',r=>{aiCalls++;return r.abort()});await page.route('**/api/search',r=>{aiCalls++;return r.abort()});
 await page.goto('http://127.0.0.1:'+server.address().port);
 assert(await page.locator('#app').isHidden());
 await page.locator('#login-email').fill('owner@example.test');await page.locator('#login-password').fill('fake-password');await page.locator('#btn-login').click();await page.locator('#app').waitFor({state:'visible'});

 await page.locator('#btn-new-post').click();
 await page.locator('#post-title-input').fill('테스트 원고');
 await page.locator('#edited-content').fill('# 테스트 원고\n\n기존 본문 검색어');
 await page.locator('#btn-save-version').click();
 assert.match(await page.locator('#version-count').innerText(),/1개/);
 await page.locator('[data-panel="details"]').click();
 await page.locator('#post-project').fill('HADA 성취력');await page.locator('#post-project').blur();
 await page.locator('#post-type').selectOption('칼럼');
 await page.locator('#post-series').fill('연재 테스트'); await page.locator('#post-episode').fill('2');
 await page.locator('#post-tags').fill('연구, 코칭');await page.locator('#post-tags').blur();
 await page.locator('[data-panel="sources"]').click();
 await page.locator('summary').filter({hasText:'참고자료 추가'}).click();
 await page.locator('#source-title').fill('검증된 연구');
 await page.locator('#source-url').fill('https://example.test/research');
 await page.locator('#source-note').fill('자료 본문 검색어');
 await page.locator('#btn-add-source').click();
 assert.match(await page.locator('#source-list').innerText(),/검증된 연구/);
 await page.locator('[data-check]').click();assert.match(await page.locator('#source-list').innerText(),/확인됨/);
 await page.locator('#btn-open-chat').click();
 assert.match(await page.locator('#chat-prompt').inputValue(),/기존 본문 검색어/);
 assert.match(await page.locator('#chat-prompt').inputValue(),/검증된 연구/);
 await page.locator('#btn-close-chat').click();
 await page.locator('#btn-preview').click();assert.match(await page.locator('#markdown-preview').innerText(),/기존 본문 검색어/);
 await page.locator('#btn-preview').click();
 await page.locator('#btn-paste-current').click();await page.locator('#import-mode').selectOption('replace');await page.locator('#import-text').fill('새로 가져온 본문');
 await page.locator('#btn-apply-import').click();assert.equal(await page.locator('#edited-content').inputValue(),'새로 가져온 본문');
 await page.locator('[data-panel="versions"]').click();assert.match(await page.locator('#versions-list').innerText(),/기존 본문 검색어/);
 await page.locator('#btn-knowledge').click();await page.locator('#btn-add-asset').click();await page.locator('#asset-title').fill('성취의 순환');await page.locator('#asset-content').fill('행동과 성취의 반복');await page.locator('#btn-save-asset').click();await page.getByText('성취의 순환',{exact:true}).waitFor();
 await page.locator('[data-filter="all"]').click();await page.locator('#search-box').fill('자료 본문 검색어');await page.locator('#board').getByText('테스트 원고',{exact:true}).click();
 await page.locator('summary').filter({hasText:'보관 자료에서 연결'}).click();
 await page.locator('#asset-link-select').selectOption({label:'성취의 순환 · 나의 통찰'});
 await page.locator('#btn-link-asset').click();assert.match(await page.locator('#source-list').innerText(),/성취의 순환/);
 await page.locator('[data-panel="details"]').click();assert.equal(await page.locator('#post-series').inputValue(),'연재 테스트');assert.equal(await page.locator('#post-episode').inputValue(),'2');
 await page.locator('#post-stage-select').selectOption('publish');assert.equal(await page.locator('#post-stage-select').inputValue(),'publish');
 // conflict protects local draft and server record.
 await page.locator('#edited-content').fill('기기 A 수정');
 let id=await page.evaluate(()=>Object.keys(window.mockFirebase.data).find(k=>window.mockFirebase.data[k].title==='테스트 원고'));
 await page.evaluate(id=>window.mockFirebase.mutate(id,{editedContent:'기기 B 변경',revision:999,writer:'other-device'}),id);
 await page.waitForTimeout(900);
 assert.equal(await page.evaluate(id=>window.mockFirebase.data[id].editedContent,id),'기기 B 변경');
 await page.locator('#btn-settings').click();assert.match(await page.locator('#recovery-status').innerText(),/1건/);
 const downloadPromise=page.waitForEvent('download');await page.locator('#btn-export-data').click();const download=await downloadPromise;const data=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert(Object.values(data.recovery).some(p=>p.editedContent==='기기 A 수정'));
 await page.locator('#btn-close-settings').click();
 await page.locator('#search-box').fill('');await page.locator('#board').getByText('테스트 원고',{exact:true}).click();
 await page.locator('#btn-logout').click();await page.locator('#login-view').waitFor({state:'visible'});assert(await page.locator('#app').isHidden());
 assert.deepEqual(errors,[]);assert.equal(aiCalls,0);
 console.log('PASS: login, editor, versions, references, knowledge, ChatGPT prompt, import, search, series, persistence conflict, backup, logout');
 // isolated demonstration: desktop and mobile screenshot, no real Firebase or auth.
 const demo=await browser.newPage({viewport:{width:1440,height:950}});await demo.route('https://www.gstatic.com/firebasejs/**',r=>r.abort());await demo.route('https://fonts.googleapis.com/**',r=>r.abort());await demo.goto('http://127.0.0.1:'+server.address().port+'/?demo=1');await demo.locator('#board-view').waitFor({state:'visible'});await demo.screenshot({path:'/tmp/writing-v3-board.png'});
 await demo.getByText('리더가 질문을 만드는 순간',{exact:true}).click();await demo.screenshot({path:'/tmp/writing-v3-editor.png'});await demo.setViewportSize({width:390,height:844});await demo.waitForTimeout(250);assert(await demo.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right<=1));await demo.screenshot({path:'/tmp/writing-v3-mobile.png',fullPage:true});
 assert.equal(await demo.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 console.log('PASS: isolated demo desktop and mobile layout');
}finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
