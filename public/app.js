// ============================================================
// 글감 데스크 — 글쓰기 파이프라인 앱
// 데이터: localStorage 기본 저장 + 선택적 Firebase Realtime DB 동기화
// AI 작업은 명시적 ChatGPT 프롬프트 복사 및 결과 가져오기 방식. 별도 AI API 호출 없음.
// ============================================================

const STAGES = [
  { id: "idea",     label: "주제 발굴",   short: "발굴", accent: "#8A8780" },
  { id: "research", label: "검색·리서치", short: "검색", accent: "#1B2A4A" },
  { id: "verify",   label: "사실 검증",   short: "검증", accent: "#1B2A4A" },
  { id: "knowhow",  label: "나의 노하우", short: "노하우", accent: "#C73E1D" },
  { id: "draft",    label: "AI 초고",     short: "초고", accent: "#C73E1D" },
  { id: "edit",     label: "수정·보강",   short: "수정", accent: "#3D6B4F" },
  { id: "seo",      label: "SEO·구조",    short: "SEO", accent: "#3D6B4F" },
  { id: "publish",  label: "발행 준비",   short: "발행", accent: "#3D6B4F" },
  { id: "done",     label: "발행 완료",   short: "완료", accent: "#26262A" },
];

const PROJECT_SEEDS = ["HADA 성취력", "꿈꿀 권리", "코칭심리학", "AI와 행정혁신", "정코치의 일상과 통찰"];
const POST_TYPES = ["블로그", "칼럼", "학술·연구", "에세이", "도서 원고", "강의·교재", "코칭 프로그램"];
const ASSET_TYPES = ["참고자료", "나의 이론", "나의 경험", "나의 통찰", "나의 문장", "연구 근거", "코칭 도구"];
const CLIENT_ID = uid();
const STAGE_INDEX = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));

function uid() {
  return Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

// 현재 사용자가 input/textarea에 포커스를 두고 타이핑 중인지 확인.
// 이 동안에는 Firebase 원격 동기화로 인한 전체 리렌더링을 막아
// 입력 중인 칸이 통째로 다시 그려지면서 입력이 끊기는 문제를 방지한다.
function isEditingActiveElement() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT";
}

function nowISO() {
  return new Date().toISOString();
}

function emptyPost() {
  return {
    id: uid(),
    title: "",
    kind: "post", project: "", contentType: "블로그", tags: "", audience: "",
    series: "", episode: "", sources: [], writingNotes: "", bodyInitialized: false, archivedAt: "", revision: 0, writer: "", editHistory: [], assetType: "나의 통찰", assetContent: "", assetSource: "",
    stage: "idea",
    createdAt: nowISO(),
    updatedAt: nowISO(),
    // 1. 주제 발굴
    ideaSeed: "",          // 사용자가 던지는 막연한 관심사/키워드
    ideaCandidates: [],    // [{id, text, score, note}] AI가 추천한 주제 후보
    ideaChosen: "",        // 최종 확정된 주제
    // 2. 검색·리서치
    researchQueries: [],   // [{id, query, result, sources:[{title,url}], createdAt}]
    researchNotes: "",     // 직접 정리한 리서치 메모
    // 3. 사실 검증
    verifyItems: [],       // [{id, claim, status: 'unchecked'|'ok'|'fail', note}]
    // 4. 나의 노하우
    knowhowNotes: "",      // 본인 경험/사례/1차 정보
    // 5. AI 초고
    draftPrompt: "",       // 사용자가 다듬은 최종 프롬프트
    draftOutput: "",       // AI가 생성한 초고
    draftHistory: [],      // 과거 생성본들 [{id, output, createdAt}]
    // 6. 수정·보강
    editedContent: "",     // 사람이 수정한 본문
    editNotes: "",         // 수정 시 참고한 점, 보강 아이디어
    // 7. SEO·구조
    seoTitle: "",
    seoDescription: "",
    seoKeywords: "",
    seoChecklist: [],       // [{id, text, checked}]
    // 8. 발행 준비
    publishChecklist: [],   // [{id, text, checked}]
    publishPlatform: "",    // 티스토리/네이버블로그 등
    publishUrl: "",
    // 9. 발행 완료
    publishedAt: "",
    notesAfter: "",         // 발행 후 성과/회고 메모
  };
}

function defaultSeoChecklist() {
  return [
    { id: uid(), text: "제목에 핵심 키워드 포함", checked: false },
    { id: uid(), text: "h2/h3 소제목 구조 정리", checked: false },
    { id: uid(), text: "메타 설명(요약) 작성", checked: false },
    { id: uid(), text: "이미지 alt 텍스트 작성", checked: false },
    { id: uid(), text: "내부/외부 링크 1개 이상 삽입", checked: false },
  ];
}

function defaultPublishChecklist() {
  return [
    { id: uid(), text: "표절·중복 검사 실행", checked: false },
    { id: uid(), text: "팩트체크 항목 전부 확인 완료", checked: false },
    { id: uid(), text: "내 경험/노하우 단락 포함 확인", checked: false },
    { id: uid(), text: "오탈자·맞춤법 검사", checked: false },
    { id: uid(), text: "썸네일/이미지 준비", checked: false },
  ];
}

// ============================================================
// Firebase Realtime DB는 빈 배열([])이나 빈 문자열("")을 저장하면
// 해당 키를 통째로 삭제하고, 다시 읽을 때 undefined를 반환한다.
// 그래서 항상 이 함수를 거쳐 배열·문자열 필드들이
// undefined가 되지 않도록 보정한다. 모든 곳에서 post를 가져올 때 이 함수를 통과시킨다.
// ============================================================
function normalizePost(raw) {
  const base = emptyPost();
  const post = { ...base, ...raw };
  const arrayFields = [
    "ideaCandidates", "researchQueries", "verifyItems",
    "draftHistory", "seoChecklist", "publishChecklist", "editHistory", "sources",
  ];
  arrayFields.forEach((key) => {
    if (!Array.isArray(post[key])) post[key] = [];
    else post[key]=post[key].filter(item=>item&&typeof item==="object"&&!Array.isArray(item));
  });
  const stringFields = [
    "kind", "project", "contentType", "tags", "audience", "archivedAt", "writer", "assetType", "assetContent", "assetSource",
    "series", "episode", "writingNotes", "title", "ideaSeed", "ideaChosen", "researchNotes", "knowhowNotes",
    "draftPrompt", "draftOutput", "editedContent", "editNotes",
    "seoTitle", "seoDescription", "seoKeywords", "publishPlatform",
    "publishUrl", "publishedAt", "notesAfter",
  ];
  stringFields.forEach((key) => {
    if (typeof post[key] !== "string") post[key] = "";
  });
  post.revision = Number.isInteger(post.revision) && post.revision >= 0 ? post.revision : 0;
  if (!STAGE_INDEX.hasOwnProperty(post.stage)) post.stage = "idea";
  return post;
}

// ============================================================
// 기본 Firebase 설정 (정을균 님의 writing-studio-jek 프로젝트)
// 별도 설정 없이 앱을 처음 열면 자동으로 이 설정으로 연결을 시도합니다.
// ============================================================
const DEFAULT_FIREBASE_CONFIG = window.WRITING_STUDIO_FIREBASE_CONFIG || {
  apiKey: "AIzaSyBpoGZ7dsuN9VmUx2nWEXZO3WumLrJNb4I",
  authDomain: "writing-studio-jek.firebaseapp.com",
  projectId: "writing-studio-jek",
  storageBucket: "writing-studio-jek.firebasestorage.app",
  messagingSenderId: "335872656979",
  appId: "1:335872656979:web:abe793eb40e314e87e28a6",
  measurementId: "G-HJERZEMH49",
  databaseURL: "https://writing-studio-jek-default-rtdb.firebaseio.com",
};

// ============================================================
// 저장소 레이어 (localStorage + 선택적 Firebase)
// ============================================================
// 로그인 후에만 자료를 불러오고, 로컬 미저장 자료는 복구용으로 남긴다.
function readLocal(key, fallback = {}) {
  try { return JSON.parse(localStorage.getItem(key) || "null") || fallback; } catch { return fallback; }
}
function validRecordId(id) { return typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id) && !["__proto__", "constructor", "prototype"].includes(id); }
function recordFingerprint(value) {
  const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])) : x;
  const copy = normalizePost(value);delete copy.writer;delete copy.revision;delete copy.updatedAt;
  return JSON.stringify(stable(copy));
}
function sameRecord(a,b){return !!a&&!!b&&recordFingerprint(a)===recordFingerprint(b);}
function normalizeRecords(raw) {
  const out = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    Object.entries(raw).forEach(([id, value]) => {
      if (validRecordId(id) && value && typeof value === "object" && !Array.isArray(value)) out[id] = normalizePost({...value, id});
    });
  }
  return out;
}
function makeRecoveryCopy(post) {
  return normalizePost({...post, id: uid(), title: "[복구본] " + (post.title || "제목 없음").replace(/^\[복구본\] /, ""), series: "", episode: "", sources: [], writingNotes: "", bodyInitialized: false, archivedAt: "", revision: 0, writer: "", createdAt: nowISO(), updatedAt: nowISO()});
}
const Store = {
  posts: {}, firebaseDb: null, firebaseEnabled: false, owner: null,
  pending: new Map(), running: new Map(), recovery: {}, remote: {}, baselines:new WeakMap(),
  LOCAL_KEY: "blogpipeline_posts_v1",
  localKey() { return "blogpipeline_recovery_v2_" + this.owner.uid; },
  persistRecovery() {
    if (!this.owner) return;
    try {
      const records = {...this.recovery};
      for (const [id, entry] of this.pending) records[id] = entry.post;
      localStorage.setItem(this.localKey(), JSON.stringify(records));
    } catch { showToast("로컬 복구용 저장 공간 부족 — JSON 백업을 내려받으세요.", "error"); }
  },
  refreshStatus() {
    const n = this.pending.size;
    const label = document.getElementById("firebase-status");
    if(label) label.textContent = !this.firebaseEnabled ? "연결 대기 중" : n ? `저장 대기/재시도 ${n}건 (로컬 복구본 보존)` : "✓ 서버 저장 완료";
    const mode = document.getElementById("storage-mode-label");
    if(mode) mode.textContent = "Firebase · 본인 계정 전용";
    const recovery = document.getElementById("recovery-status");
    if(recovery) recovery.textContent = `복구 가능한 이전/미동기 자료 ${Object.keys(this.recovery).length}건`;
  },
  async login(user) {
    const token = await user.getIdToken();
    const res = await fetch("/api/session", {headers: {Authorization: "Bearer " + token}});
    if(!res.ok) throw Error("허용된 사용자 계정인지 확인할 수 없습니다. 관리자 설정을 확인하세요.");
    this.owner = user; this.firebaseDb = firebase.database();
    const snap = await this.firebaseDb.ref("posts").get();
    this.remote = normalizeRecords(snap.val()); this.posts = {...this.remote};
    const cached = normalizeRecords(readLocal(this.localKey()));
    const legacy = localStorage.getItem(this.localKey()+":legacy-reviewed") ? {} : normalizeRecords(readLocal(this.LOCAL_KEY));
    this.recovery = {};
    for(const [id, post] of Object.entries({...legacy, ...cached})) {
      // 이전 로컬 자료와 서버 내용이 다르면 자동 덮어쓰지 않는다.
      if(!sameRecord(post,this.remote[id])) this.recovery[id] = post;
    }
    this.persistRecovery();
    this.firebaseEnabled=true;
    this.firebaseDb.ref("posts").on("value", snapshot => {
      if (this.owner !== user) return;
      const remote = normalizeRecords(snapshot.val()); this.remote = remote;
      for (const [id, post] of Object.entries(remote)) {
        if(this.pending.has(id) || (id === currentPostId && isEditingActiveElement())) continue;
        this.posts[id] = post;
      }
      for(const id of Object.keys(this.posts)) if(!remote[id] && !this.pending.has(id) && id!==currentPostId) delete this.posts[id];
      this.refreshStatus(); renderBoard();
      if(currentPostId && !isEditingActiveElement() && !this.pending.has(currentPostId)) renderPostView();
    }, () => { this.firebaseEnabled = false; this.refreshStatus(); showToast("서버 읽기 실패 — 설정과 권한을 확인하세요.", "error"); });
    this.refreshStatus();
  },
  clearSession() {
    if(this.firebaseDb) this.firebaseDb.ref("posts").off();
    this.persistRecovery(); this.owner=null; this.firebaseEnabled=false;
    this.posts={}; this.remote={}; this.recovery={}; this.pending.clear(); this.running.clear();
    this.baselines=new WeakMap();
  },
  upsertPost(raw, defer=false) {
    if(!this.owner || !validRecordId(raw.id)) return;
    const baseline=this.baselines.get(raw);
    const current=this.posts[raw.id];
    let merged=structuredClone(raw);
    if(baseline && current) {
      merged=structuredClone(current);
      for(const [key,value] of Object.entries(raw)) if(!["revision","writer","updatedAt"].includes(key)&&JSON.stringify(value)!==JSON.stringify(baseline[key])) merged[key]=structuredClone(value);
    }
    const post = normalizePost({...merged, updatedAt:nowISO()});
    this.baselines.set(raw,structuredClone(raw));
    const previous = this.pending.get(post.id);
    const remote = this.remote[post.id];
    // 같은 기기에서 이미 저장한 자기 수정은 최신 revision을 이어받고, 다른 기기의 수정은 충돌로 남긴다.
    let expected = previous?.expected ?? (baseline?.revision ?? raw.revision ?? 0);
    if (!previous && remote && remote.writer===CLIENT_ID) expected = remote.revision;
    this.posts[post.id]=post;
    this.pending.set(post.id, {post, expected}); this.persistRecovery(); this.refreshStatus();
    if(!defer) this.flush(post.id);
  },
  async flush(id) {
    if(!this.owner || !this.firebaseDb || this.running.has(id) || !this.pending.has(id)) return;
    const owner=this.owner; const entry=this.pending.get(id); const attempt={...entry, post:structuredClone(entry.post)};
    this.running.set(id,attempt);
    try {
      const result=await this.firebaseDb.ref("posts/"+id).transaction(current => {
        const rev = current ? (Number.isInteger(current.revision) ? current.revision : 0) : 0;
        if((!current && attempt.expected!==0) || (current && rev!==attempt.expected)) return;
        return {...attempt.post, revision:rev+1, writer:CLIENT_ID};
      }, undefined, false);
      if(this.owner!==owner) return;
      if(!result.committed) {
        const latest=this.pending.get(id)?.post || attempt.post;
        const conflict=makeRecoveryCopy(latest);
        this.recovery[conflict.id]=conflict;
        this.pending.delete(id);
        const server=result.snapshot.val();
        if(server) this.posts[id]=this.remote[id]=normalizePost(server); else delete this.posts[id];
        showToast("다른 기기에서 수정했습니다. 내 편집본은 복구본으로 보존했습니다 (설정 → 원고 복구).", "error");
        if(currentPostId===id) showBoardView();
      } else {
        const saved=normalizePost(result.snapshot.val()); this.remote[id]=saved;
        const latest=this.pending.get(id);
        if(latest===entry) {this.pending.delete(id); this.posts[id]=saved;}
        else if(latest) {latest.expected=saved.revision; latest.post.revision=saved.revision; latest.post.writer=CLIENT_ID; this.posts[id]=latest.post;}
      }
      this.firebaseEnabled=true;
    } catch (err) {
      if(this.owner===owner) {this.firebaseEnabled=false; showToast("서버 저장 실패 — 원고는 로컬 복구용으로 보존되었습니다.", "error");}
    } finally {
      if(this.owner===owner) {
        this.running.delete(id); this.persistRecovery(); this.refreshStatus(); renderBoard();
        if(this.firebaseEnabled && this.pending.has(id)) this.flush(id);
      }
    }
  },
  retry() { for(const id of this.pending.keys()) this.flush(id); },
  deletePost(id) { const post=this.getPost(id); if(post) {post.archivedAt=post.archivedAt ? "" : nowISO(); this.upsertPost(post);} },
  getPost(id) {if(!this.posts[id])return;const post=normalizePost(structuredClone(this.posts[id]));this.baselines.set(post,structuredClone(post));return post;},
  allPosts() { return Object.values(this.posts).map(normalizePost).sort((a,b)=>(b.updatedAt||"").localeCompare(a.updatedAt||"")); },
  async importRecords(records) {
    const normalized=normalizeRecords(records); let count=0;
    for(const [id, record] of Object.entries(normalized)) {
      if(this.posts[id]) {
        if(sameRecord(record,this.posts[id])) continue;
        this.upsertPost(makeRecoveryCopy(record));
      } else this.upsertPost({...record, revision:0, writer:""});
      count++;
    }
    this.refreshStatus(); return count;
  },
};

function downloadFile(name,body,type="application/json") {
  const url=URL.createObjectURL(new Blob([body],{type})); const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function makeBackup() {return {format:"writing-studio",schemaVersion:2,exportedAt:nowISO(),posts:Store.posts,recovery:Store.recovery};}
function parseBackup(raw) {
  if(!raw || typeof raw!=="object" || Array.isArray(raw)) throw Error("올바른 JSON 백업 파일이 아닙니다.");
  if(raw.format && (raw.format!=="writing-studio" || raw.schemaVersion!==2)) throw Error("지원하지 않는 백업 형식입니다.");
  const records=raw.format ? raw.posts : raw;
  if(!records || typeof records!=="object" || Array.isArray(records)) throw Error("원고 목록이 없습니다.");
  if(Object.keys(records).some(id=>!validRecordId(id)||!records[id]||typeof records[id]!=="object"||Array.isArray(records[id])||typeof records[id].title!=="string")) throw Error("백업 안에 잘못된 원고 항목이 있습니다.");
  return normalizeRecords(records);
}
// ============================================================
// 토스트 알림
// ============================================================
function showToast(msg, type = "info") {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast" + (type !== "info" ? " " + type : "");
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}


// v3 UI: legacy stages remain readable; four visible states are a view, not a forced migration.
const DISPLAY_STATES = [
  {id:"idea",label:"아이디어",glyph:"◇",desc:"모아 둔 글감"},
  {id:"edit",label:"집필 중",glyph:"✎",desc:"조사 · 작성 · 수정"},
  {id:"publish",label:"발행 준비",glyph:"○",desc:"완성된 원고"},
  {id:"done",label:"발행 기록",glyph:"✓",desc:"세상에 내보낸 글"},
];
let currentPostId=null, boardFilter="all", boardSearchTerm="", activePanel="sources", editingAssetId=null, importTarget=null, previewing=false, demoMode=false;
const $=id=>document.getElementById(id);
const _debounceTimers={};
function stateFor(stage){return stage==="idea"?"idea":stage==="publish"?"publish":stage==="done"?"done":"edit";}
function stateLabel(stage){return DISPLAY_STATES.find(s=>s.id===stateFor(stage))?.label||"집필 중";}
function contentOf(post){if(post.bodyInitialized)return post.editedContent || "";return post.editedContent || post.draftOutput || (post.stage==="idea" ? post.ideaSeed : "") || "";}
function escapeHtml(str){return String(str??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));}
function safeUrl(raw){try{const url=new URL(raw);return ["https:","http:"].includes(url.protocol)?url.href:"#";}catch{return "#";}}
function formatDate(iso){if(!iso)return "";const d=new Date(iso);if(Number.isNaN(+d))return "";return new Intl.DateTimeFormat("ko-KR",{month:"short",day:"numeric",year:d.getFullYear()===new Date().getFullYear()?undefined:"numeric"}).format(d);}
function optionsFor(options,selected){return options.map(v=>`<option value="${escapeHtml(v)}" ${v===selected?"selected":""}>${escapeHtml(v)}</option>`).join("");}
function textSnippet(t,len=125){return String(t||"").replace(/[#*_`>]/g,"").replace(/\s+/g," ").trim().slice(0,len);}
function matchesPost(p,term){const hay=[p.title,p.ideaSeed,p.ideaChosen,p.project,p.tags,p.contentType,p.series,p.episode,p.researchNotes,p.knowhowNotes,p.writingNotes,p.editedContent,p.draftOutput,JSON.stringify(p.sources),JSON.stringify(p.researchQueries),JSON.stringify(p.verifyItems)].join(" ").toLowerCase();return term.toLowerCase().trim().split(/\s+/).filter(Boolean).every(t=>hay.includes(t));}
function sourceUrls(text){return [...new Set((String(text||"").match(/https?:\/\/[^\s<>"\[\]]+/g)||[]).map(s=>s.replace(/[),.;!?]+$/g,"")).filter(s=>safeUrl(s)!=="#"))];}
function parseWriting(text,title=""){const body=String(text||"").trim();if(!body)return {title:"",body:""};const first=body.split(/\r?\n/).find(l=>l.trim())||"";return {title:title.trim()||first.replace(/^#{1,6}\s+/,"").replace(/^\*\*|\*\*$/g,"").trim().slice(0,140),body};}
function visibleSources(post){const list=post.sources.map(s=>({...s,legacy:false}));const urls=new Set(list.map(s=>s.url).filter(Boolean));for(const q of post.researchQueries){for(const s of q.sources||[]){if(safeUrl(s.url)!=="#"&&!urls.has(s.url)){list.push({id:"legacy-"+list.length,title:s.title||s.url,url:s.url,note:"기존 리서치 출처",legacy:true});urls.add(s.url);}}}for(const url of sourceUrls(post.researchNotes+"\n"+contentOf(post))){if(!urls.has(url)){list.push({id:"legacy-"+list.length,title:url,url,note:"원고·메모에 포함된 링크",legacy:true});urls.add(url);}}return list;}
function publishProblems(post){const issues=[];if(!contentOf(post).trim())issues.push("본문을 입력하세요.");return issues;}
function moveState(post,target){if(!DISPLAY_STATES.some(s=>s.id===target))return false;if(stateFor(post.stage)===target)return true;if(target==="done"){const errors=publishProblems(post);if(errors.length){showToast(errors.join(" / "),"error");return false;}if(!confirm("실제 발행한 원고인가요? 발행 기록으로 이동합니다."))return false;post.publishedAt ||= nowISO();}else if(target==="publish"&&!contentOf(post).trim()){showToast("먼저 본문을 작성하세요.","error");return false;}post.stage=target;saveAndRefresh(post);showToast(stateLabel(target)+" 상태로 이동했습니다.");return true;}
function saveAndRefresh(post){clearTimeout(_debounceTimers[post.id]);delete _debounceTimers[post.id];Store.upsertPost(post);renderBoard();}
function saveAndRefreshDebounced(post,delay=400){clearTimeout(_debounceTimers[post.id]);Store.upsertPost(post,true);_debounceTimers[post.id]=setTimeout(()=>{delete _debounceTimers[post.id];Store.flush(post.id);},delay);}
function saveRevision(post,reason){const body=contentOf(post);if(!body.trim())return false;if(post.editHistory.at(-1)?.text===body)return false;post.editHistory.push({id:uid(),text:body,reason,createdAt:nowISO()});return true;}
function refreshProjectOptions(){const projects=[...new Set([...PROJECT_SEEDS,...Store.allPosts().map(p=>p.project).filter(Boolean)])].sort((a,b)=>a.localeCompare(b,"ko"));const f=$("project-filter"),value=f.value;f.innerHTML='<option value="">모든 프로젝트</option>'+optionsFor(projects,value);f.value=projects.includes(value)?value:"";$("project-options").innerHTML=optionsFor(projects);const nav=$("project-nav");nav.innerHTML="";projects.forEach(project=>{const button=document.createElement("button");button.className="side-link project-link"+(f.value===project?" active-project":"");button.textContent=project;button.onclick=()=>{f.value=project;boardFilter="all";showBoardView();};nav.appendChild(button);});}
function renderBoard(){const board=$("board");if(!board)return;refreshProjectOptions();const all=Store.allPosts().filter(p=>p.kind!=="asset"),active=all.filter(p=>!p.archivedAt);const counts={all:active.length};DISPLAY_STATES.forEach(s=>counts[s.id]=active.filter(p=>stateFor(p.stage)===s.id).length);Object.entries(counts).forEach(([key,n])=>{if($("count-"+key))$("count-"+key).textContent=n;});
  document.querySelectorAll("[data-filter]").forEach(b=>b.classList.toggle("active",b.dataset.filter===boardFilter));$("btn-knowledge").classList.toggle("active",!$("knowledge-view").classList.contains("hidden"));
  const project=$("project-filter").value,type=$("type-filter").value,archived=boardFilter==="archive";const items=all.filter(p=>Boolean(p.archivedAt)===archived&&(boardFilter==="all"||archived||stateFor(p.stage)===boardFilter)&&(!project||p.project===project)&&(!type||p.contentType===type)&&matchesPost(p,boardSearchTerm));
  if($("sort-filter").value==="title")items.sort((a,b)=>(a.title||"").localeCompare(b.title||"","ko"));if($("sort-filter").value==="series")items.sort((a,b)=>(a.series||"").localeCompare(b.series||"","ko")||Number(a.episode||0)-Number(b.episode||0));
  const heading=archived?"보관함":project|| (boardFilter==="all"?"나의 원고":DISPLAY_STATES.find(s=>s.id===boardFilter)?.label||"나의 원고");$("board-heading").textContent=heading;$("board-stats").textContent=items.length+"건 · 발행 완료 "+items.filter(p=>p.stage==="done").length+"건";
  $("status-summary").innerHTML=DISPLAY_STATES.map(s=>`<button class="summary-card state-${s.id} ${boardFilter===s.id?"selected":""}" data-summary="${s.id}"><span class="summary-icon">${s.glyph}</span><span><span class="summary-label">${s.label}</span><strong>${counts[s.id]}</strong></span></button>`).join("");$("status-summary").querySelectorAll("button").forEach(b=>b.onclick=()=>{boardFilter=boardFilter===b.dataset.summary?"all":b.dataset.summary;renderBoard();});
  board.innerHTML="";if(!items.length){board.innerHTML='<div class="empty-state"><span>✎</span><h3>조건에 맞는 원고가 없습니다.</h3><p>새 글을 시작하거나 검색 조건을 변경하세요.</p></div>';return;}
  for(const post of items){const card=document.createElement("button");card.className="document-row";const status=stateFor(post.stage);const body=contentOf(post);card.innerHTML=`<span class="doc-icon state-${status}">${DISPLAY_STATES.find(s=>s.id===status).glyph}</span><span class="document-copy"><span class="document-title">${escapeHtml(post.title||post.ideaChosen||"제목 없는 원고")}</span><span class="document-snippet">${escapeHtml(textSnippet(body||post.researchNotes||post.knowhowNotes||"아직 본문이 없습니다."))}</span><span class="document-meta">${escapeHtml(post.project||"미분류")} · ${escapeHtml(post.contentType)}${post.series?" · "+escapeHtml(post.series+(post.episode?" "+post.episode+"회":"")):""}${post.tags?" · "+escapeHtml(post.tags):""}</span></span><span class="document-end"><span class="status-pill state-${status}">${stateLabel(post.stage)}</span><span class="muted doc-date">${formatDate(post.updatedAt)}</span></span><span class="chevron">›</span>`;card.onclick=()=>openPost(post.id);board.append(card);}
}
function closeMobileNav(){$("app").classList.remove("nav-open");}
function showBoardView(){currentPostId=null;$("post-view").classList.add("hidden");$("knowledge-view").classList.add("hidden");$("board-view").classList.remove("hidden");$("app").classList.remove("focus-mode");$("breadcrumb").textContent="원고 / "+(boardFilter==="all"?"전체 원고":boardFilter==="archive"?"보관함":stateLabel(boardFilter));closeMobileNav();renderBoard();}
function openPost(id){currentPostId=id;activePanel="sources";previewing=false;$("board-view").classList.add("hidden");$("knowledge-view").classList.add("hidden");$("post-view").classList.remove("hidden");$("app").classList.remove("focus-mode");$("post-view").classList.remove("context-collapsed");closeMobileNav();setPreview(false);$("btn-focus").textContent="집중 모드";$("btn-toggle-context").textContent="−";renderPostView();}
function createNewPost(asIdea=false){const p=emptyPost();p.stage=asIdea?"idea":"edit";p.project=$("project-filter").value;p.contentType=$("type-filter").value||"칼럼";p.seoChecklist=defaultSeoChecklist();p.publishChecklist=defaultPublishChecklist();Store.upsertPost(p);openPost(p.id);$("post-title-input").focus();}
function changeField(key,value,immediate=false){const p=Store.getPost(currentPostId);if(!p)return;p[key]=value;if(key==="editedContent")p.bodyInitialized=true;if(immediate)saveAndRefresh(p);else saveAndRefreshDebounced(p);return p;}
function renderPostView(){const p=Store.getPost(currentPostId);if(!p){showBoardView();return;}$("breadcrumb").textContent="원고 / "+(p.title||"새 글");$("post-title-input").value=p.title||"";$("post-stage-select").innerHTML=DISPLAY_STATES.map(s=>`<option value="${s.id}">${s.label}</option>`).join("");$("post-stage-select").value=stateFor(p.stage);$("doc-metadata-summary").textContent=[p.project||"미분류",p.contentType,p.series].filter(Boolean).join(" · ");$("btn-delete-post").textContent=p.archivedAt?"보관 해제":"보관";$("edited-content").value=contentOf(p);$("version-count").textContent="버전 "+(p.editHistory.length+p.draftHistory.length)+"개";updateWordCount();if(previewing)renderMarkdown();renderContext(p);}
function updateWordCount(){const text=$("edited-content").value;$("word-count").textContent=text.length.toLocaleString("ko-KR")+"자 · "+(text.trim()?text.trim().split(/\s+/).length:0).toLocaleString("ko-KR")+"단어";}
function renderMarkdown(){const text=$("edited-content").value;const root=$("markdown-preview");root.replaceChildren();for(const line of text.split(/\r?\n/)){const match=line.match(/^(#{1,6})\s+(.*)$/);let tag="p",value=line;if(match){tag="h"+Math.min(match[1].length+1,4);value=match[2];}else if(/^>\s?/.test(line)){tag="blockquote";value=line.replace(/^>\s?/,"");}else if(/^[-*]\s+/.test(line)){value="• "+line.slice(2);}const el=document.createElement(tag);if(!value.trim()&&!match){el.className="preview-space";el.textContent=" ";}else{const parts=value.split(/(\*\*[^*]+\*\*)/g);parts.forEach(t=>{if(t.startsWith("**")&&t.endsWith("**")){const b=document.createElement("strong");b.textContent=t.slice(2,-2);el.append(b);}else el.append(document.createTextNode(t));});}root.append(el);}}
function setPreview(enabled){previewing=enabled;$("edited-content").classList.toggle("hidden",enabled);$("markdown-preview").classList.toggle("hidden",!enabled);$("btn-preview").textContent=enabled?"편집으로":"미리보기";if(enabled)renderMarkdown();}
function selectPanel(panel){activePanel=panel;const p=Store.getPost(currentPostId);if(p)renderContext(p);}
function renderContext(p){const root=$("stage-panels");document.querySelectorAll("[data-panel]").forEach(b=>b.classList.toggle("active",b.dataset.panel===activePanel));if(activePanel==="sources")renderSources(root,p);else if(activePanel==="notes")renderNotes(root,p);else if(activePanel==="versions")renderVersions(root,p);else renderDetails(root,p);}
function renderSources(root,p){const all=visibleSources(p);root.innerHTML=`<div class="panel-intro"><div><h3>연결된 자료 <span class="count">${all.length}</span></h3><p class="muted">기사, 논문, URL, 연구 메모를 원고에 연결하세요.</p></div></div>
  <label class="search-wrap mini"><span>⌕</span><input id="source-search" placeholder="이 원고의 자료 검색" aria-label="연결된 자료 검색"></label>
  <details class="entry-details"><summary>＋ 참고자료 추가</summary><label>자료 제목<input id="source-title" placeholder="논문·기사 제목"></label><label>URL 또는 DOI<input id="source-url" placeholder="https://… 또는 DOI"></label><div class="two-fields"><label>저자·기관<input id="source-author"></label><label>발표일<input id="source-date" type="date"></label></div><label>핵심 내용<textarea id="source-note" rows="3" placeholder="무엇을 참고할 것인가"></textarea></label><button id="btn-add-source" class="btn primary wide">자료 저장</button></details>
  <details class="entry-details"><summary>＋ 보관 자료에서 연결</summary><select id="asset-link-select" aria-label="연결할 자료"><option value="">지식 자산 선택</option></select><button id="btn-link-asset" class="btn soft wide">이 원고에 연결</button></details><div id="source-list"></div>`;
  const assets=Store.allPosts().filter(a=>a.kind==="asset"&&!a.archivedAt);root.querySelector("#asset-link-select").innerHTML='<option value="">지식 자산 선택</option>'+assets.map(a=>`<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)} · ${escapeHtml(a.assetType)}</option>`).join("");
  const draw=term=>{const list=root.querySelector("#source-list");list.replaceChildren();const shown=all.filter(s=>[s.title,s.url,s.note,s.author].join(" ").toLowerCase().includes(term.toLowerCase()));if(!shown.length){list.innerHTML='<p class="empty-mini">아직 등록한 자료가 없습니다.</p>';return;}
    shown.forEach(s=>{const el=document.createElement("article");el.className="source-card";const href=safeUrl(s.url);el.innerHTML=`<div class="source-head"><span class="type-pill">${s.legacy?"기존 자료":s.verified?"확인됨":"미확인"}</span><button data-copy class="btn small ghost">복사</button></div><h4>${escapeHtml(s.title||s.url||"제목 없음")}</h4><p class="muted">${escapeHtml([s.author,formatDate(s.date)].filter(Boolean).join(" · "))}</p>${href!=="#"?`<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank">원문 열기 ↗</a>`:`<p class="muted">${escapeHtml(s.url||"")}</p>`}<p class="source-note">${escapeHtml(s.note||"")}</p><div class="row wrap">${s.legacy?'<button data-adopt class="btn small soft">정식 자료로 등록</button>':'<button data-check class="btn small soft">'+(s.verified?"확인 해제":"확인 표시")+'</button><button data-edit class="btn small ghost">수정</button><button data-unlink class="btn small ghost">연결 해제</button>'}<button data-asset class="btn small ghost">지식 자산 저장</button></div>`;
    el.querySelector("[data-copy]").onclick=()=>copyText([s.title,s.author,s.date,s.url,s.note].filter(Boolean).join("\n"));el.querySelector("[data-adopt]")?.addEventListener("click",()=>saveSource({...s,id:uid(),legacy:undefined,verified:false}));el.querySelector("[data-check]")?.addEventListener("click",()=>saveSource({...s,verified:!s.verified}));el.querySelector("[data-edit]")?.addEventListener("click",()=>{const title=root.querySelector("#source-title");title.value=s.title||"";root.querySelector("#source-url").value=s.url||"";root.querySelector("#source-author").value=s.author||"";root.querySelector("#source-date").value=s.date||"";root.querySelector("#source-note").value=s.note||"";root.querySelector(".entry-details").open=true;root.querySelector("#btn-add-source").dataset.edit=s.id;root.querySelector("#btn-add-source").textContent="자료 수정 저장";title.focus();});el.querySelector("[data-unlink]")?.addEventListener("click",()=>{if(!confirm("이 원고의 자료 연결을 해제할까요?"))return;const now=Store.getPost(currentPostId);now.sources=now.sources.filter(v=>v.id!==s.id);saveAndRefresh(now);renderContext(now);});el.querySelector("[data-asset]").onclick=()=>{const asset=emptyPost();asset.kind="asset";asset.title=s.title||s.url||"참고자료";asset.project=p.project;asset.assetType="참고자료";asset.assetSource=s.url||"";asset.assetContent=[s.author,s.date,s.note].filter(Boolean).join("\n")||s.title||s.url;Store.upsertPost(asset);showToast("자료·지식 자산에 보관했습니다.");};list.append(el);});};
  function saveSource(value){const now=Store.getPost(currentPostId);if(!now)return;const {legacy,...clean}=value;const idx=now.sources.findIndex(s=>s.id===clean.id);if(idx>=0)now.sources[idx]=clean;else now.sources.push(clean);saveAndRefresh(now);renderContext(now);}
  root.querySelector("#source-search").oninput=e=>draw(e.target.value);root.querySelector("#btn-add-source").onclick=e=>{const title=root.querySelector("#source-title").value.trim(),url=root.querySelector("#source-url").value.trim(),note=root.querySelector("#source-note").value.trim();if(!title&&!url&&!note){showToast("제목, 출처 또는 메모를 입력하세요.","error");return;}const old=p.sources.find(s=>s.id===e.target.dataset.edit);saveSource({id:old?.id||uid(),title:title||url||"자료 메모",url,author:root.querySelector("#source-author").value.trim(),date:root.querySelector("#source-date").value,note,verified:old?.verified||false,assetId:old?.assetId||""});};
  root.querySelector("#btn-link-asset").onclick=()=>{const asset=assets.find(a=>a.id===root.querySelector("#asset-link-select").value);if(!asset)return;if(p.sources.some(s=>s.assetId===asset.id)){showToast("이미 연결한 자료입니다.");return;}saveSource({id:uid(),title:asset.title,url:asset.assetSource,note:asset.assetContent,author:"",date:"",assetId:asset.id,verified:false});};draw("");
}
function field(root,id,key,p,placeholder=""){const node=root.querySelector("#"+id);node.value=p[key]||"";node.oninput=e=>changeField(key,e.target.value);}
function renderNotes(root,p){root.innerHTML=`<h3>집필 메모</h3><label>나의 생각·구상<textarea id="writing-notes" rows="7" placeholder="글의 핵심 주장, 떠오른 문장, 보강할 아이디어"></textarea></label><label>리서치 메모<textarea id="research-notes" rows="7" placeholder="자료를 읽고 정리한 내용"></textarea></label><label>경험·노하우<textarea id="knowhow-notes" rows="5" placeholder="나만의 경험과 관점"></textarea></label><details class="entry-details" ${p.ideaSeed||p.ideaChosen||p.verifyItems.length?"":"hidden"}><summary>기존 기획·검증 기록</summary><label>처음 글감<textarea id="idea-seed" rows="3"></textarea></label><label>확정 주제<textarea id="idea-chosen" rows="2"></textarea></label><div id="legacy-claims"></div></details><details class="entry-details"><summary>수정·발행 후 메모</summary><label>수정 메모<textarea id="edit-notes" rows="4"></textarea></label><label>발행 후 기록<textarea id="after-notes" rows="4"></textarea></label></details>`;
  [["writing-notes","writingNotes"],["research-notes","researchNotes"],["knowhow-notes","knowhowNotes"],["idea-seed","ideaSeed"],["idea-chosen","ideaChosen"],["edit-notes","editNotes"],["after-notes","notesAfter"]].forEach(([id,key])=>field(root,id,key,p));const claims=root.querySelector("#legacy-claims");if(p.verifyItems.length){claims.innerHTML='<h4>사실 검증 기록</h4>'+p.verifyItems.map(i=>`<div class="legacy-claim"><b>${escapeHtml(i.status==="ok"?"확인됨":i.status==="excluded"?"제외":i.status==="fail"?"오류":"미확인")}</b><p>${escapeHtml(i.claim)}</p><small>${escapeHtml(i.note)}</small></div>`).join("");}}
function renderVersions(root,p){const versions=[...p.editHistory.map(v=>({...v,text:v.text})),...p.draftHistory.map(v=>({...v,text:v.output,reason:v.reason||"기존 AI 초고"}))].sort((a,b)=>(b.createdAt||"").localeCompare(a.createdAt||""));root.innerHTML='<h3>원고 버전</h3><p class="muted">중요한 시점에 버전을 보존하고 언제든 이전 글로 돌아갈 수 있습니다.</p><div id="versions-list"></div>';const list=root.querySelector("#versions-list");if(!versions.length){list.innerHTML='<p class="empty-mini">보관한 버전이 없습니다. 상단의 버전 저장을 눌러 보세요.</p>';return;}versions.forEach(v=>{const el=document.createElement("article");el.className="source-card";el.innerHTML=`<div class="source-head"><strong>${escapeHtml(v.reason||"저장 버전")}</strong><small class="muted">${formatDate(v.createdAt)}</small></div><p>${escapeHtml(textSnippet(v.text,160))}</p><details><summary>전체 내용 보기</summary><pre>${escapeHtml(v.text)}</pre></details><div class="row"><button class="btn soft small" data-restore>이 버전으로 복원</button><button class="btn ghost small" data-copy>복사</button></div>`;el.querySelector("[data-copy]").onclick=()=>copyText(v.text||"");el.querySelector("[data-restore]").onclick=()=>{if(!confirm("현재 원고를 먼저 버전으로 보존하고 이 버전을 복원할까요?"))return;const now=Store.getPost(currentPostId);saveRevision(now,"복원 전 자동 보존");now.editedContent=v.text||"";now.bodyInitialized=true;saveAndRefresh(now);renderPostView();showToast("이전 버전을 복원했습니다.");};list.append(el);});}
function renderDetails(root,p){root.innerHTML=`<h3>원고 정보</h3><label>프로젝트<input id="post-project" list="project-options" placeholder="프로젝트 선택 또는 추가"></label><label>글 유형<select id="post-type">${optionsFor(POST_TYPES,p.contentType)}</select></label><div class="two-fields"><label>연재명<input id="post-series" placeholder="예: 꿈꿀 권리"></label><label>회차<input id="post-episode" placeholder="7"></label></div><label>태그<input id="post-tags" placeholder="쉼표로 구분"></label><label>예상 독자<input id="post-audience" placeholder="예: 관리자, 전문 코치"></label><details class="entry-details" open><summary>발행 정보</summary><label>발행 매체<input id="publish-platform" placeholder="예: 정코치닷컴"></label><label>발행 URL<input id="publish-url" placeholder="https://…"></label><label>발행일<input id="published-at" type="date"></label></details><details class="entry-details"><summary>검색 노출 정보</summary><label>검색 제목<input id="seo-title"></label><label>메타 요약<textarea id="seo-description" rows="3"></textarea></label><label>키워드<input id="seo-keywords"></label></details><details class="entry-details"><summary>기존 발행·구조 점검표</summary><div id="legacy-checks"></div></details>`;
  [["post-project","project"],["post-series","series"],["post-episode","episode"],["post-tags","tags"],["post-audience","audience"],["publish-platform","publishPlatform"],["publish-url","publishUrl"],["seo-title","seoTitle"],["seo-description","seoDescription"],["seo-keywords","seoKeywords"]].forEach(([id,key])=>field(root,id,key,p));root.querySelector("#post-type").onchange=e=>changeField("contentType",e.target.value,true);const date=root.querySelector("#published-at");date.value=(p.publishedAt||"").slice(0,10);date.onchange=e=>changeField("publishedAt",e.target.value,true);
  const checks=root.querySelector("#legacy-checks");for(const key of ["seoChecklist","publishChecklist"]){p[key].forEach((i)=>{const label=document.createElement("label");label.className="check-label";const cb=document.createElement("input");cb.type="checkbox";cb.checked=!!i.checked;cb.onchange=()=>{const now=Store.getPost(currentPostId);const check=now[key].find(x=>x.id===i.id);if(check){check.checked=cb.checked;saveAndRefresh(now);}};label.append(cb,document.createTextNode(i.text));checks.append(label);});}
}
const TASK_TEXT={research:"최근의 신뢰할 수 있는 원문·연구를 검색하고, 출처 제목·기관·발표일·URL·핵심 사실·해석의 한계를 정리해 주세요.",idea:"아래의 글감 및 참고자료를 바탕으로 차별적인 주제 후보 3개를 추천하고, 가장 가치 있는 주제와 선정 이유를 제시해 주세요.",draft:"독자와 주제에 맞는 완성도 높은 Markdown 초고를 작성해 주세요. 핵심 주장, 구체적 사례 및 확인 가능한 참고자료를 포함하세요.",revise:"기존 원고의 필자 문체와 사실을 존중하며 논지, 문장, 구조를 다듬어 주세요. 수정한 전문과 변경 요약을 구분해 주세요.",verify:"원고의 사실·수치·인용·출처를 확인하고, 확인됨·오류·미확인을 구분해 제시해 주세요. 출처 링크와 수정 제안을 제시하세요."};
function buildChatPrompt(p,task="draft",extra=""){const refs=visibleSources(p).map(s=>[s.title,s.author,s.date,s.url,s.note,s.verified?"확인됨":"확인 필요"].filter(Boolean).join(" | ")).join("\n");return [TASK_TEXT[task]||TASK_TEXT.draft,"[제목] "+(p.title||p.ideaChosen||"미정"),"[프로젝트/유형/독자] "+[p.project,p.contentType,p.audience].filter(Boolean).join(" / "),"[글감·메모]\n"+[p.ideaSeed,p.writingNotes,p.knowhowNotes,p.researchNotes].filter(Boolean).join("\n\n"),"[연결 자료]\n"+refs,"[기존 검증 기록 — 제외 및 오류 항목은 사용하지 마세요]\n"+p.verifyItems.filter(i=>task==="verify"||i.status==="ok").map(i=>String(i.status)+" | "+(i.claim||"")+" | "+(i.note||"")).join("\n"),"[원고]\n"+contentOf(p),extra.trim()?"[추가 요청]\n"+extra.trim():"","출처와 사실을 꾸며내지 마세요. 인과관계와 조사 범위를 명확히 하고, 확인할 수 없는 사항은 확인 필요로 표시하세요. 결과는 글감 데스크에 붙여넣기 쉬운 Markdown으로 제공해 주세요."].filter(Boolean).join("\n\n");}
function buildDefaultDraftPrompt(p){return buildChatPrompt({...p,researchNotes:"",sources:[],researchQueries:[],writingNotes:p.verifyItems.filter(i=>i.status==="ok").map(i=>i.claim+" "+i.note).join("\n")},"draft");}
async function copyText(text){try{await navigator.clipboard.writeText(text);showToast("복사했습니다.");}catch{const t=document.createElement("textarea");t.value=text;t.style.position="fixed";t.style.opacity="0";document.body.appendChild(t);t.select();const done=document.execCommand("copy");t.remove();showToast(done?"복사했습니다.":"복사 실패: 직접 선택해 복사하세요.",done?"info":"error");}}
function openChat(){const p=Store.getPost(currentPostId);if(!p)return;$("chat-extra").value="";$("chat-task").value=contentOf(p).trim()?"revise":"draft";$("chat-modal").classList.remove("hidden");refreshChatPrompt();}
function refreshChatPrompt(){const p=Store.getPost(currentPostId);if(p)$("chat-prompt").value=buildChatPrompt(p,$("chat-task").value,$("chat-extra").value);}
function openImport(target=null){importTarget=target;$("import-title").value="";$("import-text").value="";$("writing-file").value="";$("import-mode-row").classList.toggle("hidden",!target);$("import-mode").value=target?"append":"new";$("import-modal").classList.remove("hidden");}
function applyImport(){const data=parseWriting($("import-text").value,$("import-title").value);if(!data.body){showToast("가져올 본문을 입력하세요.","error");return;}const mode=$("import-mode").value;let p;if(importTarget&&mode!=="new"){p=Store.getPost(importTarget);if(!p)return;saveRevision(p,"가져오기 전 자동 보존");p.editedContent=mode==="replace"?data.body:[contentOf(p),data.body].filter(Boolean).join("\n\n");p.bodyInitialized=true;if(!p.title)p.title=data.title;if(p.stage==="idea")p.stage="edit";}else{p=emptyPost();p.stage="edit";p.title=data.title;p.editedContent=data.body;p.bodyInitialized=true;p.project=$("project-filter").value;p.contentType=$("type-filter").value||"칼럼";}saveAndRefresh(p);$("import-modal").classList.add("hidden");openPost(p.id);showToast("원고를 가져왔습니다.");}
function showKnowledgeView(){currentPostId=null;$("board-view").classList.add("hidden");$("post-view").classList.add("hidden");$("knowledge-view").classList.remove("hidden");$("breadcrumb").textContent="자료·지식 자산";$("app").classList.remove("focus-mode");closeMobileNav();document.querySelectorAll("[data-filter]").forEach(b=>b.classList.remove("active"));$("btn-knowledge").classList.add("active");renderKnowledge();}
function renderLinkedSources(term,type,archived){
  const root=$("library-linked");root.replaceChildren();if(archived||type)return;
  const entries=Store.allPosts().filter(p=>p.kind!=="asset"&&!p.archivedAt).flatMap(p=>visibleSources(p).map(s=>({p,s}))).filter(({p,s})=>[p.title,p.project,s.title,s.url,s.note,s.author].join(" ").toLowerCase().includes(term));
  const h=document.createElement("h2");h.textContent="원고에 연결된 참고자료 · "+entries.length+"건";root.append(h);
  if(!entries.length){const n=document.createElement("p");n.className="muted";n.textContent="조건에 맞는 참고자료가 없습니다.";root.append(n);return;}
  const grid=document.createElement("div");grid.className="knowledge-grid";root.append(grid);
  for(const {p,s} of entries){const el=document.createElement("article");el.className="panel-card asset-card";el.innerHTML=`<span class="type-pill">${s.legacy?"기존 자료":s.verified?"확인됨":"미확인"}</span><h3>${escapeHtml(s.title||s.url||"제목 없음")}</h3><p class="muted">${escapeHtml([s.author,formatDate(s.date)].filter(Boolean).join(" · "))}</p><p>${escapeHtml(textSnippet(s.note,220))}</p><p class="muted">연결 원고: ${escapeHtml(p.title||"제목 없는 원고")}</p><div class="row wrap"><button data-post class="btn soft small">원고 열기</button>${safeUrl(s.url)!=="#" ? `<a href="${escapeHtml(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">원문 열기 ↗</a>`:""}</div>`;el.querySelector("[data-post]").onclick=()=>openPost(p.id);grid.append(el);}
}
function renderKnowledge(){const term=$("asset-search").value.trim().toLowerCase(),type=$("asset-type-filter").value,archived=$("asset-archive-filter").checked;const assets=Store.allPosts().filter(p=>p.kind==="asset"&&Boolean(p.archivedAt)===archived&&(!type||p.assetType===type)&&[p.title,p.project,p.assetContent,p.assetType,p.assetSource].join(" ").toLowerCase().includes(term));const list=$("knowledge-list");list.replaceChildren();renderLinkedSources(term,type,archived);if(!assets.length){list.innerHTML='<div class="empty-state"><span>▤</span><h3>보관된 자료가 없습니다.</h3><p>링크·논문·경험·연구자료를 등록해 활용하세요.</p></div>';return;}assets.forEach(a=>{const el=document.createElement("article");el.className="panel-card asset-card";el.innerHTML=`<span class="type-pill">${escapeHtml(a.assetType)} · ${escapeHtml(a.project||"미분류")}</span><h3>${escapeHtml(a.title||"제목 없음")}</h3><p>${escapeHtml(textSnippet(a.assetContent,250))}</p>${safeUrl(a.assetSource)!=="#"?`<a href="${escapeHtml(safeUrl(a.assetSource))}" target="_blank" rel="noopener noreferrer">원문 열기 ↗</a>`:`<small class="muted">${escapeHtml(a.assetSource)}</small>`}<div class="row wrap"><button class="btn soft small" data-edit>편집</button><button class="btn ghost small" data-copy>내용 복사</button><button class="btn ghost small" data-archive>${a.archivedAt?"보관 해제":"보관"}</button></div>`;el.querySelector("[data-edit]").onclick=()=>editAsset(a.id);el.querySelector("[data-copy]").onclick=()=>copyText([a.title,a.assetContent,a.assetSource].join("\n"));el.querySelector("[data-archive]").onclick=()=>{if(confirm("이 자료의 보관 상태를 변경할까요?")){Store.deletePost(a.id);renderKnowledge();}};list.append(el);});}
function editAsset(id=null){const p=id?Store.getPost(id):emptyPost();editingAssetId=id;$("asset-title").value=p.title;$("asset-type").innerHTML=optionsFor(ASSET_TYPES,p.assetType);$("asset-project").value=p.project;$("asset-source").value=p.assetSource;$("asset-content").value=p.assetContent;$("asset-editor").classList.remove("hidden");$("asset-title").focus();}
function saveAsset(){const p=editingAssetId?Store.getPost(editingAssetId):emptyPost();const title=$("asset-title").value.trim(),content=$("asset-content").value.trim(),source=$("asset-source").value.trim();if(!title||(!content&&!source)){showToast("제목과 자료 내용 또는 출처를 입력하세요.","error");return;}Object.assign(p,{kind:"asset",title,assetType:$("asset-type").value,project:$("asset-project").value.trim(),assetContent:content,assetSource:source});Store.upsertPost(p);$("asset-editor").classList.add("hidden");renderKnowledge();refreshProjectOptions();showToast("자료 저장을 요청했습니다.");}
function startDemo(){demoMode=true;Store.owner={uid:"isolated-demo"};Store.firebaseEnabled=true;Store.posts={};Store.refreshStatus=()=>{$("save-status").textContent="체험용 · 임시 보관";$("storage-mode-label").textContent="예시 자료만 사용 (서버 미연결)";$("firebase-status").textContent="실제 원고에 접근하지 않습니다.";$("recovery-status").textContent="실제 복구 자료 없음";};Store.upsertPost=(raw)=>{Store.posts[raw.id]=normalizePost({...raw,updatedAt:nowISO()});Store.refreshStatus();renderBoard();};Store.flush=()=>{};Store.persistRecovery=()=>{};Store.recovery={};const samples=[["리더가 질문을 만드는 순간","리더십 노트","publish","# 질문하는 리더\n\n리더의 역할은 구성원이 문제를 발견하고 안전하게 시도할 수 있도록 돕는 것이다.\n\n## 첫 번째 질문\n어디에서 일이 막히고 있습니까?"],["작은 행동의 힘","성장 연구","edit","작은 행동이 쌓일 때, 우리는 자신에 대한 새로운 믿음을 만들어 간다.\n\n## 구상\n행동과 성취의 연결을 설명한다."],["일에서 자신감을 키우는 방법","심리학 노트","idea","자기효능감과 조직 내 혁신행동의 관계를 탐구한다."],["반복 업무를 줄이는 방법","업무 개선","done","현장의 불편을 새로운 업무 방식으로 전환하는 경험을 정리한다."]];samples.forEach(([title,project,stage,body])=>{const p=emptyPost();Object.assign(p,{title,project,stage,editedContent:stage==="idea"?"":body,ideaSeed:stage==="idea"?body:"",contentType:"칼럼",tags:"예시 자료"});if(stage==="publish"){p.sources=[{id:uid(),title:"팀의 심리적 안전감과 학습행동",url:"https://doi.org/10.2307/2666999",author:"Amy Edmondson",date:"1999-06-01",note:"팀에서 질문과 학습이 가능한 환경에 관한 연구. 실제 출처이며 데모 원고와 연결된 예시.",verified:true}];p.writingNotes="현장 사례를 먼저 제시하고, 세 가지 실천 질문으로 연결합니다.";}Store.posts[p.id]=p;});const a=emptyPost();Object.assign(a,{kind:"asset",title:"코칭 질문의 역할",assetType:"나의 통찰",assetContent:"답을 지시하기보다 문제를 스스로 발견하고 행동할 수 있도록 돕는 질문.",assetSource:"체험용 예시",project:"리더십 노트"});Store.posts[a.id]=a;$("demo-badge").classList.remove("hidden");$("login-view").classList.add("hidden");$("app").classList.remove("hidden");$("btn-logout").textContent="체험 종료";$("btn-logout").onclick=()=>{const url=new URL(location.href);url.searchParams.delete("demo");location.assign(url.href);};Store.refreshStatus();showBoardView();}
function allowedDemo(){return new URLSearchParams(location.search).get("demo")==="1"&&(/^(localhost|127\.0\.0\.1)$/.test(location.hostname)||/^deploy-preview-\d+--writing-studio-jek\.netlify\.app$/.test(location.hostname));}
function initApp(){
  $("type-filter").innerHTML='<option value="">모든 유형</option>'+optionsFor(POST_TYPES);$("asset-type-filter").innerHTML='<option value="">모든 자료</option>'+optionsFor(ASSET_TYPES);
  if(allowedDemo())startDemo();else try{firebase.initializeApp(DEFAULT_FIREBASE_CONFIG);const auth=firebase.auth();const loginStatus=$("login-status");auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).then(()=>{auth.onAuthStateChanged(async user=>{if(!user){Store.clearSession();currentPostId=null;$("app").classList.add("hidden");$("board").replaceChildren();$("stage-panels").replaceChildren();$("knowledge-list").replaceChildren();$("library-linked").replaceChildren();$("asset-editor").classList.add("hidden");$("post-view").classList.add("hidden");$("edited-content").value="";$("post-title-input").value="";$("markdown-preview").replaceChildren();for(const id of ["settings-modal","import-modal","chat-modal"])$(id).classList.add("hidden");for(const id of ["import-text","import-title","chat-prompt","chat-extra","asset-content","asset-title","asset-source","asset-project","asset-search","search-box"])$(id).value="";$("login-view").classList.remove("hidden");return;}loginStatus.textContent="계정 및 저장소 확인 중…";try{await Store.login(user);$("login-password").value="";$("login-view").classList.add("hidden");$("app").classList.remove("hidden");showBoardView();}catch(e){loginStatus.textContent=e.message;await auth.signOut();}});$("login-form").onsubmit=async e=>{e.preventDefault();$("btn-login").disabled=true;try{await auth.signInWithEmailAndPassword($("login-email").value.trim(),$("login-password").value);}catch{$("login-status").textContent="로그인 실패: 이메일 또는 비밀번호를 확인하세요.";}finally{$("btn-login").disabled=false;}};}).catch(()=>{loginStatus.textContent="인증 세션 초기화 실패"});$("btn-logout").onclick=async()=>{if(Store.pending.size&&!confirm("서버 저장을 확인하지 못한 내용은 로컬 복구용으로 남습니다. 로그아웃할까요?"))return;Store.persistRecovery();await auth.signOut();};}catch{$("login-status").textContent="Firebase 연결을 확인하세요.";}
  document.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>{boardFilter=b.dataset.filter;$("project-filter").value="";showBoardView();});$("brand-home").onclick=e=>{e.preventDefault();boardFilter="all";$("project-filter").value="";showBoardView();};$("mobile-menu").onclick=()=>$("app").classList.toggle("nav-open");$("btn-new-post").onclick=()=>createNewPost();$("btn-new-idea").onclick=()=>createNewPost(true);$("btn-back").onclick=showBoardView;$("btn-knowledge").onclick=showKnowledgeView;for(const id of ["project-filter","type-filter","sort-filter"])$(id).onchange=renderBoard;$("search-box").oninput=e=>{boardSearchTerm=e.target.value;renderBoard();};$("asset-search").oninput=renderKnowledge;$("asset-type-filter").onchange=renderKnowledge;$("asset-archive-filter").onchange=renderKnowledge;$("btn-add-asset").onclick=()=>editAsset();$("btn-save-asset").onclick=saveAsset;$("btn-cancel-asset").onclick=()=>$("asset-editor").classList.add("hidden");
  $("post-title-input").oninput=e=>changeField("title",e.target.value);$("edited-content").oninput=e=>{changeField("editedContent",e.target.value);updateWordCount();};$("post-stage-select").onchange=e=>{const p=Store.getPost(currentPostId);if(p){moveState(p,e.target.value);renderPostView();}};$("btn-delete-post").onclick=()=>{if(currentPostId&&confirm("원고의 보관 상태를 변경할까요? 복구할 수 있습니다.")){Store.deletePost(currentPostId);showBoardView();}};
  $("btn-save-version").onclick=()=>{const p=Store.getPost(currentPostId);if(!p)return;if(saveRevision(p,"수동 저장")){saveAndRefresh(p);$("version-count").textContent="버전 "+(p.editHistory.length+p.draftHistory.length)+"개";if(activePanel==="versions")renderContext(p);showToast("현재 버전을 보존했습니다.");}else showToast("새롭게 보존할 본문 변경이 없습니다.");};
  $("btn-focus").onclick=()=>{const active=$("app").classList.toggle("focus-mode");$("btn-focus").textContent=active?"집중 모드 종료":"집중 모드";};$("btn-toggle-context").onclick=()=>{const collapsed=$("post-view").classList.toggle("context-collapsed");$("btn-toggle-context").textContent=collapsed?"+":"−";};$("btn-preview").onclick=()=>setPreview(!previewing);$("btn-copy-body").onclick=()=>copyText($("edited-content").value);$("btn-export-markdown").onclick=()=>{const p=Store.getPost(currentPostId);if(p)downloadFile((p.title||"원고").replace(/[\\/:*?"<>|]/g,"_")+".md",contentOf(p),"text/markdown;charset=utf-8");};
  document.querySelectorAll("[data-format]").forEach(b=>b.onclick=()=>{if(previewing)setPreview(false);const t=$("edited-content"),a=t.selectionStart,z=t.selectionEnd,val=t.value.slice(a,z);let value;if(b.dataset.format==="bold")value="**"+(val||"강조할 내용")+"**";else if(b.dataset.format==="h2")value="\n## "+(val||"소제목")+"\n";else if(b.dataset.format==="quote")value="\n> "+(val||"인용문")+"\n";else value="\n- "+(val||"목록")+"\n";t.setRangeText(value,a,z,"end");t.dispatchEvent(new Event("input",{bubbles:true}));t.focus();});document.querySelectorAll("[data-panel]").forEach(b=>b.onclick=()=>selectPanel(b.dataset.panel));
  $("btn-open-chat").onclick=openChat;$("btn-close-chat").onclick=()=>$("chat-modal").classList.add("hidden");$("chat-task").onchange=refreshChatPrompt;$("chat-extra").oninput=refreshChatPrompt;$("btn-copy-prompt").onclick=()=>copyText($("chat-prompt").value);
  $("btn-import-writing").onclick=()=>openImport(null);$("btn-paste-current").onclick=()=>openImport(currentPostId);$("btn-close-import").onclick=()=>$("import-modal").classList.add("hidden");$("btn-apply-import").onclick=applyImport;$("writing-file").onchange=async e=>{const file=e.target.files[0];if(file){$("import-text").value=await file.text();if(!$("import-title").value)$("import-title").value=file.name.replace(/\.(md|txt)$/i,"");}};
  $("btn-settings").onclick=()=>{$("settings-modal").classList.remove("hidden");Store.refreshStatus();};$("btn-close-settings").onclick=()=>$("settings-modal").classList.add("hidden");$("btn-retry-sync").onclick=()=>Store.retry();$("btn-export-data").onclick=()=>downloadFile("writing-studio-backup-"+nowISO().slice(0,10)+".json",JSON.stringify(makeBackup(),null,2));$("btn-import-data").onclick=()=>$("import-file-input").click();$("import-file-input").onchange=async e=>{const file=e.target.files[0];e.target.value="";if(!file)return;try{const raw=JSON.parse(await file.text());const imported=parseBackup(raw);const records={...imported};for(const p of Object.values(raw.format?normalizeRecords(raw.recovery):{})){const c=makeRecoveryCopy(p);records[c.id]=c;}if(confirm(Object.keys(records).length+"건을 가져올까요? 기존 자료와 충돌하면 별도 복구본을 만듭니다.")){const count=await Store.importRecords(records);renderBoard();showToast(count+"건 저장 요청");}}catch(err){showToast(err.message,"error");}};
  $("btn-recover-local").onclick=async()=>{if(!Object.keys(Store.recovery).length){showToast("복구할 원고가 없습니다.");return;}if(confirm("복구 자료를 기존 자료와 별도로 보존할까요?")){const records={...Store.recovery};const count=await Store.importRecords(records);Store.recovery={};localStorage.setItem(Store.localKey()+":legacy-reviewed","1");Store.persistRecovery();Store.refreshStatus();renderBoard();showToast(count+"건 복구 저장 요청");}};
  for(const id of ["settings-modal","import-modal","chat-modal"])$(id).onclick=e=>{if(e.target.id===id)$(id).classList.add("hidden");};window.addEventListener("online",()=>Store.retry());window.addEventListener("beforeunload",e=>{if(Store.pending.size){Store.persistRecovery();e.preventDefault();e.returnValue="";}});if(!demoMode)renderBoard();
}
document.addEventListener("DOMContentLoaded",initApp);
