const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const storage=new Map(), db={};
const el={textContent:'',classList:{add(){},remove(){}},innerHTML:'',value:'',checked:false};
const context=vm.createContext({console,Date,Math,JSON,structuredClone,setTimeout,clearTimeout,URL,Blob,fetch:async()=>{},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},document:{addEventListener(){},getElementById:()=>el,activeElement:null},window:{addEventListener(){}},confirm:()=>true});
vm.runInContext(fs.readFileSync('public/app.js','utf8'),context);
const run=code=>vm.runInContext(code,context); 
run('renderBoard = () => {}; renderPostView=()=>{}; showToast=()=>{}; showBoardView=()=>{};');
const get=expr=>JSON.parse(run('JSON.stringify('+expr+')'));
(async()=>{
  assert.equal(run('escapeHtml(\'"><script>\')'),'&quot;&gt;&lt;script&gt;');
  assert.equal(run('safeUrl("javascript:alert(1)")'),'#');
  const legacy={id:'old1',title:'기존 글',stage:'edit',editedContent:'원고',updatedAt:'2026-12-01T01:00:00Z',createdAt:'2026-12-01T00:00:00Z'};
  context.legacy=legacy;
  assert.equal(run('parseBackup({old1:legacy}).old1.project'),'');
  assert.equal(run('parseBackup({format:"writing-studio",schemaVersion:2,posts:{old1:legacy}}).old1.contentType'),'블로그');
  assert.throws(()=>run('parseBackup({format:"writing-studio",schemaVersion:999,posts:{}})'));
  assert.equal(run('sameRecord({...legacy, revision:1}, {...legacy, revision:9, writer:"else"})'),true);
  context.fakeUser={uid:'owner-test'};
  context.fakeDb={ref(name){const id=name.split('/')[1];return{async transaction(fn){let value=fn(db[id]??null);if(value===undefined)return{committed:false,snapshot:{val:()=>db[id]}};db[id]=value;return{committed:true,snapshot:{val:()=>db[id]}};}}}};
  run('Store.owner=fakeUser; Store.firebaseDb=fakeDb;Store.firebaseEnabled=true;Store.posts.old1=normalizePost(legacy);');
  // Two edit surfaces independently modify metadata and article without clobbering each other.
  run('var editor=Store.getPost("old1"); var metadata=Store.getPost("old1");metadata.project="HADA 성취력";Store.upsertPost(metadata,true);editor.editedContent="수정 원고";Store.upsertPost(editor,true);');
  assert.equal(run('Store.posts.old1.project'),'HADA 성취력');
  assert.equal(run('Store.posts.old1.editedContent'),'수정 원고');
  await run('Store.flush("old1")');
  assert.equal(db.old1.editedContent,'수정 원고');assert.equal(db.old1.revision,1);
  // A later edit from another device must not be overwritten.
  run('var draft=Store.getPost("old1");draft.editedContent="내가 작업한 내용";Store.upsertPost(draft,true);');
  db.old1={...db.old1,revision:2,writer:'another-device',editedContent:'다른 기기의 최신 글'};
  await run('Store.flush("old1")');
  assert.equal(db.old1.editedContent,'다른 기기의 최신 글');
  assert(get('Object.values(Store.recovery)').some(p=>p.editedContent==='내가 작업한 내용'));
  assert.equal(run('Store.posts.old1.editedContent'),'다른 기기의 최신 글');
  // Import clash creates a separate record, does not overwrite.
  await run('Store.importRecords({old1:{...legacy,editedContent:"과거 백업"}})');
  await new Promise(r=>setTimeout(r,10));
  assert.equal(db.old1.editedContent,'다른 기기의 최신 글');
  assert(Object.values(db).some(p=>p.id!=='old1'&&p.editedContent==='과거 백업'));
  const blocked=run('publishProblems(normalizePost({...legacy,publishChecklist:[],publishUrl:"javascript:bad"})).length');assert(blocked>0);
  assert.equal(run('publishProblems(normalizePost({...legacy,verifyItems:[{status:"excluded",note:"기각된 주장"}],publishChecklist:[{checked:true}],publishUrl:"https://example.test/post",publishPlatform:"test"})).length'),0);
  assert.match(run('buildDefaultDraftPrompt(normalizePost({...legacy,contentType:"칼럼",verifyItems:[{status:"ok",claim:"검증됨",note:"DOI"}, {status:"fail",claim:"위험한 미검증 주장",note:"오류"}]}))'),/칼럼/);
  assert(!run('buildDefaultDraftPrompt(normalizePost({...legacy,verifyItems:[{status:"fail",claim:"미검증 주장",note:"오류"}]}))').includes('미검증 주장'));
  console.log('PASS: legacy+v2 backup validation, HTML/URL escaping, independent edits, revision conflict recovery, safe import, publication gate, prompt');
})().catch(e=>{console.error(e);process.exitCode=1;});
