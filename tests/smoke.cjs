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
const server=http.createServer((req,res)=>{let file=path.resolve('public',req.url==='/'?'index.html':req.url.slice(1));if(!file.startsWith(path.resolve('public')+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':'text/css');res.end(fs.readFileSync(file));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try {
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 let page=await browser.newPage({viewport:{width:1400,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://www.gstatic.com/firebasejs/**',r=>r.fulfill({body:r.request().url().includes('firebase-app-compat')?mock:'',contentType:'application/javascript'}));
 await page.route('https://fonts.googleapis.com/**',r=>r.abort());
 await page.route('https://fonts.gstatic.com/**',r=>r.abort());
 await page.route('**/api/session',r=>r.fulfill({json:{authenticated:true}}));
 await page.route('**/api/claude',r=>r.fulfill({json:{content:[{type:'text',text:'수정 제안 내용'}],usage:{input_tokens:50,output_tokens:30}}}));
 await page.goto('http://127.0.0.1:'+server.address().port);
 assert(await page.locator('#app').isHidden());
 await page.locator('#login-email').fill('owner@example.test');await page.locator('#login-password').fill('fake-password');await page.locator('#btn-login').click();await page.locator('#app').waitFor({state:'visible'});
 await page.locator('#btn-new-post').click();
 await page.locator('#post-title-input').fill('테스트 원고');
 await page.locator('#post-project').fill('HADA 성취력'); await page.locator('#post-project').blur();
 await page.locator('#post-type').selectOption('칼럼');
 await page.locator('#post-tags').fill('성취, 코칭'); await page.locator('#post-tags').blur();
 await page.locator('#post-stage-select').selectOption('edit');
 await page.locator('#edited-content').fill('기존 원고'); await page.locator('#btn-save-version').click();
 page.once('dialog',d=>d.accept('문장을 간결하게'));
 await page.locator('#btn-ai-improve').click();await page.locator('#proposal-text').waitFor({state:'visible'});
 assert.equal(await page.locator('#edited-content').inputValue(),'기존 원고');
 await page.locator('#proposal-apply').click();assert.equal(await page.locator('#edited-content').inputValue(),'수정 제안 내용');
 assert.match(await page.locator('#edit-versions').innerText(),/AI 수정 전/);
 await page.locator('#post-stage-select').selectOption('done');
 assert.equal(await page.locator('#post-stage-select').inputValue(),'edit','unchecked publication blocked');
 await page.locator('#btn-knowledge').click();await page.locator('#btn-add-asset').click();await page.locator('#asset-title').fill('성취의 순환');await page.locator('#asset-content').fill('행동과 성취의 반복');await page.locator('#btn-save-asset').click();
 await page.getByText('성취의 순환',{exact:true}).waitFor();
 await page.locator('#btn-knowledge-back').click();await page.getByText('테스트 원고',{exact:true}).click();await page.locator('[data-stage="knowhow"]').click();await page.locator('#knowhow-asset').selectOption({label:'나의 통찰 · 성취의 순환'});await page.locator('#btn-insert-asset').click();assert.match(await page.locator('#knowhow-notes').inputValue(),/행동과 성취의 반복/);
 // project and body survive independent field edits
 await page.locator('#btn-back').click();await page.locator('#project-filter').selectOption('HADA 성취력');await page.getByText('테스트 원고',{exact:true}).click();assert.equal(await page.locator('#post-type').inputValue(),'칼럼');assert.equal(await page.locator('#post-tags').inputValue(),'성취, 코칭');
 // no overwrite when another device saves while editor has unsaved changes
 await page.locator('[data-stage="edit"]').click();await page.locator('#edited-content').fill('기기 A 새 편집');
 let id=await page.evaluate(()=>Object.keys(window.mockFirebase.data).find(k=>window.mockFirebase.data[k].title==='테스트 원고'));
 await page.evaluate(id=>window.mockFirebase.mutate(id,{editedContent:'기기 B 변경',revision:999,writer:'other-device'}),id);
 await page.waitForTimeout(900);
 assert.equal(await page.evaluate(id=>window.mockFirebase.data[id].editedContent,id),'기기 B 변경');
 await page.locator('#btn-settings').click();await page.waitForTimeout(100);assert.match(await page.locator('#recovery-status').innerText(),/1건/);
 // backup is v2 and recovery kept
 const downloadPromise=page.waitForEvent('download');await page.locator('#btn-export-data').click();const download=await downloadPromise;const data=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert.equal(data.schemaVersion,2);assert(Object.values(data.recovery).some(p=>p.editedContent==='기기 A 새 편집'));
 await page.locator('#btn-close-settings').click();
 // test soft archive and recovery
 await page.getByText('테스트 원고',{exact:true}).click();
 page.once('dialog',d=>d.accept());await page.locator('#btn-delete-post').click();await page.locator('#archive-filter').check();await page.getByText('테스트 원고',{exact:true}).click();assert.equal(await page.locator('#btn-delete-post').innerText(),'보관 해제');
 await page.locator('#btn-back').click();await page.locator('#btn-logout').click();await page.locator('#login-view').waitFor({state:'visible'});assert(await page.locator('#app').isHidden());
 assert.deepEqual(errors,[]);
 console.log('PASS: sign-in gate, project/type/tags, AI proposal & revision, publication gate, reusable asset, conflict recovery, JSON backup, archive & logout');
}finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
