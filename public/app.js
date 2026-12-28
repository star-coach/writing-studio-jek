// ============================================================
// 글감 데스크 — 글쓰기 파이프라인 앱
// 데이터: localStorage 기본 저장 + 선택적 Firebase Realtime DB 동기화
// AI 호출: /api/claude (텍스트 생성), /api/search (웹 검색 포함 생성)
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
const ASSET_TYPES = ["나의 이론", "나의 경험", "나의 통찰", "나의 문장", "연구 근거", "코칭 도구"];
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
  return tag === "TEXTAREA" || tag === "INPUT";
}

function nowISO() {
  return new Date().toISOString();
}

function emptyPost() {
  return {
    id: uid(),
    title: "",
    kind: "post", project: "", contentType: "블로그", tags: "", audience: "",
    archivedAt: "", revision: 0, writer: "", editHistory: [], assetType: "나의 통찰", assetContent: "", assetSource: "",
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
    "draftHistory", "seoChecklist", "publishChecklist", "editHistory",
  ];
  arrayFields.forEach((key) => {
    if (!Array.isArray(post[key])) post[key] = [];
    else post[key]=post[key].filter(item=>item&&typeof item==="object"&&!Array.isArray(item));
  });
  const stringFields = [
    "kind", "project", "contentType", "tags", "audience", "archivedAt", "writer", "assetType", "assetContent", "assetSource",
    "title", "ideaSeed", "ideaChosen", "researchNotes", "knowhowNotes",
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
  return normalizePost({...post, id: uid(), title: "[복구본] " + (post.title || "제목 없음").replace(/^\[복구본\] /, ""), archivedAt: "", revision: 0, writer: "", createdAt: nowISO(), updatedAt: nowISO()});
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

// ============================================================
// API 호출 헬퍼
// ============================================================
async function authHeaders() {
  if(!Store.owner) throw Error("로그인이 필요합니다.");
  return {"Content-Type":"application/json", Authorization:"Bearer "+await Store.owner.getIdToken()};
}
function recordUsage(data, type) {
  if (!Store.owner) return;
  const key="writing_usage_"+Store.owner.uid; const date=new Date().toLocaleDateString("sv-SE");
  const all=readLocal(key); const daily=all[date]||{calls:0,input:0,output:0,search:0};
  daily.calls++; daily.input+=data.usage?.input_tokens||0; daily.output+=data.usage?.output_tokens||0; daily.search+=data.usage?.server_tool_use?.web_search_requests||0; all[date]=daily;
  try{localStorage.setItem(key,JSON.stringify(all));}catch{};
  const el=document.getElementById("usage-status");if(el)el.textContent=`오늘 성공 ${daily.calls}건 · 입력 ${daily.input} / 출력 ${daily.output} 토큰 · 검색 ${daily.search}회 (현재 기기)`;
}
async function callClaude(messages, systemPrompt, maxTokens) {
  const res = await fetch("/api/claude", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({
      messages,
      system: systemPrompt,
      max_tokens: maxTokens || 4096,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "AI 호출 실패");
  }
  recordUsage(data);
  const textBlocks = (data.content || []).filter((c) => c.type === "text").map((c) => c.text);
  return textBlocks.join("\n");
}

async function callSearch(query, instruction) {
  const res = await fetch("/api/search", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ query, instruction }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "검색 호출 실패");
  }
  recordUsage(data);
  const textBlocks = (data.content || []).filter((c) => c.type === "text").map((c) => c.text);
  // 출처 추출 (web_search_tool_result 안의 citations 등에서)
  const sources = [];
  (data.content || []).forEach((block) => {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      block.content.forEach((item) => {
        if (item.url) sources.push({ title: item.title || item.url, url: item.url });
      });
    }
  });
  return { text: textBlocks.join("\n"), sources };
}

// ============================================================
// 보드(칸반) 렌더링
// ============================================================
let currentPostId = null;
let boardSearchTerm = "";
function optionsFor(options, selected) {return options.map(v=>`<option value="${escapeHtml(v)}" ${v===selected?"selected":""}>${escapeHtml(v)}</option>`).join("");}
function refreshProjectOptions() {
  const projects=[...new Set([...PROJECT_SEEDS,...Store.allPosts().map(p=>p.project).filter(Boolean)])].sort();
  const filter=document.getElementById("project-filter"), value=filter.value;
  filter.innerHTML='<option value="">모든 프로젝트</option>'+optionsFor(projects,value); filter.value=projects.includes(value)?value:"";
  document.getElementById("project-options").innerHTML=optionsFor(projects);
}
let editingAssetId=null;
function showKnowledgeView() {
  currentPostId=null; document.getElementById("board-view").classList.add("hidden");document.getElementById("post-view").classList.add("hidden");document.getElementById("knowledge-view").classList.remove("hidden");renderKnowledge();
}
function renderKnowledge() {
  const term=document.getElementById("asset-search").value.trim().toLowerCase();
  const archived=document.getElementById("asset-archive-filter").checked;
  const assets=Store.allPosts().filter(p=>p.kind==='asset'&&Boolean(p.archivedAt)===archived && [p.title,p.project,p.assetContent,p.assetType,p.assetSource].join(" ").toLowerCase().includes(term));
  const list=document.getElementById("knowledge-list"); list.innerHTML="";
  for(const asset of assets) {
    const el=document.createElement("article");el.className="panel-card asset-card";
    el.innerHTML=`<small>${escapeHtml(asset.assetType)} · ${escapeHtml(asset.project||"미분류")}</small><h3>${escapeHtml(asset.title||"제목 없음")}</h3><p>${escapeHtml(asset.assetContent)}</p><div class="hint">${escapeHtml(asset.assetSource)}</div><div class="panel-tools"><button class="btn btn-secondary btn-small asset-edit">편집</button><button class="btn btn-danger-ghost btn-small asset-archive">${asset.archivedAt?"보관 해제":"보관"}</button></div>`;
    el.querySelector('.asset-edit').onclick=()=>editAsset(asset.id);
    el.querySelector('.asset-archive').onclick=()=>{if(confirm(asset.archivedAt?"자산을 보관 해제할까요?":"자산을 보관하시겠습니까? 백업에는 남습니다.")){Store.deletePost(asset.id);renderKnowledge();}};
    list.appendChild(el);
  }
  if(!assets.length)list.textContent="아직 등록된 지식 자산이 없습니다.";
}
function editAsset(id=null) {
  const asset=id?Store.getPost(id):emptyPost(); editingAssetId=id;
  document.getElementById("asset-title").value=asset.title;
  document.getElementById("asset-type").innerHTML=optionsFor(ASSET_TYPES,asset.assetType);
  document.getElementById("asset-project").value=asset.project;
  document.getElementById("asset-content").value=asset.assetContent;
  document.getElementById("asset-source").value=asset.assetSource;
  document.getElementById("asset-editor").classList.remove("hidden");document.getElementById("asset-title").focus();
}
function saveAsset() {
  const title=document.getElementById("asset-title").value.trim(), content=document.getElementById("asset-content").value.trim();
  if(!title||!content){showToast("제목과 내용을 입력하세요.","error");return;}
  const asset=editingAssetId?Store.getPost(editingAssetId):emptyPost();
  if(!asset)return;
  Store.upsertPost({...asset,kind:"asset",title,assetType:document.getElementById("asset-type").value,project:document.getElementById("asset-project").value.trim(),assetContent:content,assetSource:document.getElementById("asset-source").value.trim()});
  document.getElementById("asset-editor").classList.add("hidden");renderKnowledge();refreshProjectOptions();showToast("지식 자산 저장을 요청했습니다.");
}
function openAssetForPost(post) {
  const assets=Store.allPosts().filter(p=>p.kind==='asset'&&!p.archivedAt);
  if(!assets.length){showToast("먼저 지식 자산을 등록하세요.");return;}
  return assets;
}

function renderBoard() {
  const board = document.getElementById("board");
  board.innerHTML = "";
  refreshProjectOptions();
  const project=document.getElementById("project-filter").value, type=document.getElementById("type-filter").value, archived=document.getElementById("archive-filter").checked;
  const allPosts = Store.allPosts().filter((p) => {
    if (p.kind === "asset" || Boolean(p.archivedAt)!==archived || (project && p.project!==project) || (type && p.contentType!==type)) return false;
    if (!boardSearchTerm) return true;
    const term = boardSearchTerm.toLowerCase();
    return (
      (p.title || "").toLowerCase().includes(term) ||
      (p.ideaChosen || "").toLowerCase().includes(term) ||
      [p.ideaSeed,p.project,p.tags,p.contentType,p.knowhowNotes].join(" ").toLowerCase().includes(term)
    );
  });

  STAGES.forEach((stage) => {
    const col = document.createElement("div");
    col.className = "board-column";
    col.style.setProperty("--col-accent", stage.accent);

    const postsInStage = allPosts.filter((p) => p.stage === stage.id);

    col.innerHTML = `
      <div class="board-column-head">
        <span class="board-column-title">${stage.label}</span>
        <span class="board-column-count">${postsInStage.length}</span>
      </div>
      <div class="board-column-body" id="col-body-${stage.id}"></div>
    `;
    board.appendChild(col);

    const body = col.querySelector(".board-column-body");
    if (postsInStage.length === 0) {
      const hint = document.createElement("div");
      hint.className = "empty-column-hint";
      hint.textContent = "비어 있음";
      body.appendChild(hint);
    } else {
      postsInStage.forEach((post) => {
        const card = document.createElement("div");
        card.className = "post-card";
        card.style.setProperty("--col-accent", stage.accent);
        const titleText = post.title || post.ideaChosen || "(제목 없음)";
        const isUntitled = !post.title;
        card.innerHTML = `
          <div class="post-card-title ${isUntitled ? "untitled" : ""}">${escapeHtml(titleText)}</div>
          <div class="post-card-meta">
            <span>${escapeHtml(post.project || "미분류")} · ${escapeHtml(post.contentType)}</span><span>${formatDate(post.updatedAt)}</span>
          </div>
        `;
        card.addEventListener("click", () => openPost(post.id));
        body.appendChild(card);
      });
    }
  });

  document.getElementById("board-stats").textContent =
    `전체 ${allPosts.length}건 · 발행완료 ${allPosts.filter((p) => p.stage === "done").length}건`;
}

function escapeHtml(str) {
  return String(str??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
function safeUrl(raw) {try{const url=new URL(raw);return ["https:","http:"].includes(url.protocol)?url.href:"#";}catch{return "#";}}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// ============================================================
// 화면 전환
// ============================================================
function showBoardView() {
  document.getElementById("board-view").classList.remove("hidden");
  document.getElementById("post-view").classList.add("hidden");
  document.getElementById("knowledge-view").classList.add("hidden");
  currentPostId = null;
  renderBoard();
}

function openPost(id) {
  currentPostId = id; activeStageTab=Store.getPost(id)?.stage||"idea";
  document.getElementById("knowledge-view").classList.add("hidden");
  document.getElementById("board-view").classList.add("hidden");
  document.getElementById("post-view").classList.remove("hidden");
  renderPostView();
}

function createNewPost() {
  const post = emptyPost();
  post.project=document.getElementById("project-filter").value;
  post.contentType=document.getElementById("type-filter").value||"블로그";
  post.seoChecklist = defaultSeoChecklist();
  post.publishChecklist = defaultPublishChecklist();
  Store.upsertPost(post);
  openPost(post.id);
}

// ============================================================
// 글 상세(워크스페이스) 뷰
// ============================================================
let activeStageTab = "idea";

function renderPostView() {
  const post = Store.getPost(currentPostId);
  if (!post) { showBoardView(); return; }

  document.getElementById("post-title-input").value = post.title || "";
  document.getElementById("post-project").value=post.project;
  document.getElementById("post-type").innerHTML=optionsFor(POST_TYPES,post.contentType);
  document.getElementById("post-tags").value=post.tags;
  document.getElementById("post-audience").value=post.audience;
  document.getElementById("btn-delete-post").textContent=post.archivedAt?"보관 해제":"보관";

  const stageSelect = document.getElementById("post-stage-select");
  stageSelect.innerHTML = STAGES.map((s) => `<option value="${s.id}">${s.label}</option>`).join("");
  stageSelect.value = post.stage;

  if (!STAGES.find((s) => s.id === activeStageTab)) activeStageTab = post.stage;
  renderStageTabs(post);
  renderStagePanels(post);
}

function renderStageTabs(post) {
  const tabsEl = document.getElementById("stage-tabs");
  const currentIdx = STAGE_INDEX[post.stage];
  tabsEl.innerHTML = STAGES.map((s, i) => {
    const isDone = i < currentIdx;
    const isActive = s.id === activeStageTab;
    return `
      <button class="stage-tab ${isActive ? "active" : ""} ${isDone ? "done" : ""}" data-stage="${s.id}">
        <span class="num">${isDone ? "✓" : i + 1}</span>
        <span>${s.short}</span>
      </button>
    `;
  }).join("");

  tabsEl.querySelectorAll(".stage-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeStageTab = btn.dataset.stage;
      renderStageTabs(post);
      renderStagePanels(post);
    });
  });
}

function renderStagePanels(post) {
  const panelsEl = document.getElementById("stage-panels");
  panelsEl.innerHTML = STAGES.map((s) => `<div class="stage-panel ${s.id === activeStageTab ? "active" : ""}" id="panel-${s.id}"></div>`).join("");

  const renderers = {
    idea: renderIdeaPanel,
    research: renderResearchPanel,
    verify: renderVerifyPanel,
    knowhow: renderKnowhowPanel,
    draft: renderDraftPanel,
    edit: renderEditPanel,
    seo: renderSeoPanel,
    publish: renderPublishPanel,
    done: renderDonePanel,
  };

  const container=document.getElementById(`panel-${activeStageTab}`);
  if (renderers[activeStageTab]) renderers[activeStageTab](container,post);
}

function saveAndRefresh(post, skipFullRerender) {
  clearTimeout(_debounceTimers[post.id]);delete _debounceTimers[post.id];
  Store.upsertPost(post);
  if (!skipFullRerender) renderBoard();
}

// 텍스트 입력(input/textarea)처럼 타이핑마다 발생하는 변경은 매 키 입력마다
// Firebase에 쓰지 않고 일정 시간(디바운스) 후 한 번만 저장한다.
// 불필요한 네트워크 쓰기를 줄이고, 자신이 쓴 데이터의 echo가 타이핑 도중
// 돌아와 입력을 끊는 문제를 추가로 줄여준다.
const _debounceTimers = {};
function saveAndRefreshDebounced(post, delay = 500) {
  const key = post.id;
  if (_debounceTimers[key]) clearTimeout(_debounceTimers[key]);
  Store.upsertPost(post,true);
  _debounceTimers[key] = setTimeout(() => {delete _debounceTimers[key];Store.flush(key);}, delay);
}

function publishProblems(post) {
  const issues=[];
  if(!post.editedContent.trim()) issues.push("최종 본문이 비어 있습니다.");
  if(post.researchQueries.length&&!post.verifyItems.length) issues.push("리서치가 있는 원고에는 검증 항목을 등록하세요.");
  if(post.verifyItems.some(i=>!["ok","excluded"].includes(i.status)||!String(i.note||"").trim())) issues.push("사실 검증: 모든 항목을 근거와 함께 확인하거나 본문에서 제외하세요.");
  if(!post.publishChecklist.length||post.publishChecklist.some(i=>!i.checked)) issues.push("발행 점검표를 완료하세요.");
  if(!post.publishPlatform.trim()||!/^https?:\/\//i.test(post.publishUrl.trim())) issues.push("발행 플랫폼과 실제 발행 URL을 입력하세요.");
  return issues;
}
function advanceStage(post, nextStageId) {
  if(nextStageId==='done') { const problems=publishProblems(post);if(problems.length){showToast(problems.join(" / "),"error");return false;} post.publishedAt ||= nowISO(); }
  post.stage = nextStageId;
  saveAndRefresh(post);
  activeStageTab = nextStageId;
  renderPostView();
  showToast(`'${STAGES.find(s=>s.id===nextStageId).label}' 단계로 이동했습니다.`, "success");return true;
}

function nextStageId(currentId) {
  const idx = STAGE_INDEX[currentId];
  return STAGES[Math.min(idx + 1, STAGES.length - 1)].id;
}

// ============================================================
// 1단계: 주제 발굴
// ============================================================
function renderIdeaPanel(container, post) {
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">막연한 관심사를 던져보세요</h3>
          <p class="panel-desc">전문 분야, 최근 겪은 일, 자주 받는 질문 등 키워드나 한두 문장이면 충분합니다.</p>
        </div>
      </div>
      <div class="field-group">
        <textarea id="idea-seed" class="field" placeholder="예: 개별주택가격 이의신청 절차가 민원인들에게 헷갈리는 부분이 많다">${escapeHtml(post.ideaSeed)}</textarea>
      </div>
      <div class="panel-tools">
        <button id="btn-suggest-ideas" class="btn btn-primary">AI에게 주제 추천받기</button>
      </div>
      <div id="idea-ai-output" class="ai-output hidden" style="margin-top:14px;"></div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">주제 후보</h3>
          <p class="panel-desc">마음에 드는 후보를 선택하면 최종 주제로 확정됩니다.</p>
        </div>
      </div>
      <div class="idea-list" id="idea-candidates-list"></div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">확정된 주제</h3>
        </div>
      </div>
      <input id="idea-chosen" class="field" placeholder="후보에서 선택하거나 직접 입력하세요" value="${escapeHtml(post.ideaChosen)}" />
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-idea-next" class="btn btn-primary" ${!post.ideaChosen ? "disabled" : ""}>주제 확정 → 검색·리서치로 이동</button>
      </div>
    </div>
  `;

  container.querySelector("#idea-seed").addEventListener("input", (e) => {
    post.ideaSeed = e.target.value;
    saveAndRefreshDebounced(post);
  });

  container.querySelector("#idea-chosen").addEventListener("input", (e) => {
    post.ideaChosen = e.target.value;
    if (!post.title) post.title = e.target.value;
    saveAndRefreshDebounced(post);
    container.querySelector("#btn-idea-next").disabled = !post.ideaChosen;
  });

  container.querySelector("#btn-suggest-ideas").addEventListener("click", async () => {
    if (!post.ideaSeed.trim()) {
      showToast("관심사나 키워드를 먼저 입력해주세요.", "error");
      return;
    }
    const outputEl = container.querySelector("#idea-ai-output");
    outputEl.classList.remove("hidden");
    outputEl.classList.add("loading");
    outputEl.textContent = "주제를 구상하는 중…";
    const btn = container.querySelector("#btn-suggest-ideas");
    btn.disabled = true;
    try {
      const system = `너는 블로그 콘텐츠 기획 전문가다. 사용자는 한국의 공공기관 실무자이자 코칭 전문가로, 주택가격평가/세무행정/코칭심리학 등 전문 분야를 갖고 있다. 사용자가 던진 관심사를 바탕으로, 검색 수요가 있으면서도 경쟁이 적은 블로그 주제 5개를 추천하라. 각 주제는 "제목 후보"와 "이 주제가 좋은 이유(1줄)"를 함께 제시하라. 반드시 아래 JSON 배열 형식으로만 응답하라. 다른 설명, 코드블록 표시 없이 순수 JSON만 출력하라.
형식: [{"title": "제목 후보", "reason": "이 주제가 좋은 이유"}, ...]`;
      const userMsg = `관심사/키워드: ${post.ideaSeed}`;
      const raw = await callClaude([{ role: "user", content: userMsg }], system, 1500);
      let parsed;
      try {
        const cleaned = raw.replace(/```json|```/g, "").trim();
        parsed = JSON.parse(cleaned);
      } catch (e) {
        outputEl.classList.remove("loading");
        outputEl.textContent = raw;
        showToast("AI 응답을 목록으로 변환하지 못해 원문으로 표시했습니다.", "error");
        return;
      }
      post.ideaCandidates = parsed.map((p) => ({ id: uid(), text: p.title, score: p.reason, note: "" }));
      outputEl.classList.add("hidden");
      saveAndRefresh(post, true);
      renderIdeaPanel(container, post);
      showToast("주제 후보 " + parsed.length + "개를 받았습니다.", "success");
    } catch (e) {
      outputEl.classList.remove("loading");
      outputEl.textContent = "오류: " + e.message;
      showToast("주제 추천 중 오류가 발생했습니다: " + e.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  const listEl = container.querySelector("#idea-candidates-list");
  if (post.ideaCandidates.length === 0) {
    listEl.innerHTML = `<div class="empty-column-hint">아직 추천받은 주제가 없습니다.</div>`;
  } else {
    listEl.innerHTML = post.ideaCandidates.map((c) => `
      <div class="idea-item ${post.ideaChosen === c.text ? "picked" : ""}" data-id="${escapeHtml(c.id)}">
        <div class="idea-item-text">
          <div>${escapeHtml(c.text)}</div>
          <div class="hint">${escapeHtml(c.score || "")}</div>
        </div>
        <button class="btn btn-small btn-secondary pick-idea-btn" data-text="${escapeHtml(c.text)}">이 주제로</button>
      </div>
    `).join("");
    listEl.querySelectorAll(".pick-idea-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        post.ideaChosen = btn.dataset.text;
        if (!post.title) post.title = post.ideaChosen;
        saveAndRefresh(post, true);
        renderIdeaPanel(container, post);
      });
    });
  }

  container.querySelector("#btn-idea-next").addEventListener("click", () => {
    advanceStage(post, "research");
  });
}

// ============================================================
// 2단계: 검색·리서치
// ============================================================
function renderResearchPanel(container, post) {
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">주제: ${escapeHtml(post.ideaChosen || "(미확정)")}</h3>
          <p class="panel-desc">검색하고 싶은 질문이나 키워드를 입력하면 AI가 웹을 검색해 출처와 함께 정리해줍니다.</p>
        </div>
      </div>
      <div class="field-group" style="display:flex; gap:8px;">
        <input id="research-query-input" class="field" placeholder="예: 개별주택가격 이의신청 처리 기한 법적 근거" />
        <button id="btn-run-research" class="btn btn-primary" style="flex-shrink:0;">검색 실행</button>
      </div>
      <div id="research-ai-output" class="ai-output hidden"></div>
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">리서치 기록</h3></div>
      <div id="research-history-list"></div>
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">직접 정리한 메모</h3></div>
      <textarea id="research-notes" class="field" placeholder="검색 결과 중 중요한 부분, 추가로 확인해야 할 점 등을 직접 정리하세요">${escapeHtml(post.researchNotes)}</textarea>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-research-next" class="btn btn-primary">리서치 완료 → 사실 검증으로 이동</button>
      </div>
    </div>
  `;

  container.querySelector("#research-notes").addEventListener("input", (e) => {
    post.researchNotes = e.target.value;
    saveAndRefreshDebounced(post);
  });

  container.querySelector("#btn-run-research").addEventListener("click", async () => {
    const queryInput = container.querySelector("#research-query-input");
    const query = queryInput.value.trim();
    if (!query) { showToast("검색할 질문이나 키워드를 입력하세요.", "error"); return; }
    const outputEl = container.querySelector("#research-ai-output");
    outputEl.classList.remove("hidden");
    outputEl.classList.add("loading");
    outputEl.textContent = "웹을 검색하는 중…";
    const btn = container.querySelector("#btn-run-research");
    btn.disabled = true;
    try {
      const instruction = `다음 질문에 대해 웹에서 최신 정보를 검색하고, 한국어로 핵심 사실을 정리해줘. 출처가 불분명한 내용은 추측하지 말고, 검색으로 확인된 사실만 정리해줘. 질문: ${query}`;
      const result = await callSearch(query, instruction);
      outputEl.classList.remove("loading");
      outputEl.textContent = result.text;
      const entry = {
        id: uid(),
        query,
        result: result.text,
        sources: result.sources || [],
        createdAt: nowISO(),
      };
      post.researchQueries.push(entry);
      saveAndRefresh(post, true);
      renderResearchPanel(container, post);
      queryInput.value = "";
      showToast("검색 결과를 기록했습니다.", "success");
    } catch (e) {
      outputEl.classList.remove("loading");
      outputEl.textContent = "오류: " + e.message;
      showToast("검색 중 오류: " + e.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  const historyEl = container.querySelector("#research-history-list");
  if (post.researchQueries.length === 0) {
    historyEl.innerHTML = `<div class="empty-column-hint">아직 검색 기록이 없습니다.</div>`;
  } else {
    historyEl.innerHTML = post.researchQueries.slice().reverse().map((entry) => `
      <div class="source-card">
        <div style="font-weight:700; font-size:13px; margin-bottom:6px;">${escapeHtml(entry.query)}</div>
        <div class="source-card-note" style="white-space:pre-wrap;">${escapeHtml(entry.result)}</div>
        ${(entry.sources || []).length > 0 ? `
          <div style="margin-top:8px; display:flex; flex-direction:column; gap:4px;">
            ${entry.sources.map((s) => `<a href="${escapeHtml(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px;">↗ ${escapeHtml(s.title)}</a>`).join("")}
          </div>
        ` : ""}
        <div class="hint" style="margin-top:6px;">${formatDate(entry.createdAt)}</div>
        <button class="btn btn-small btn-danger-ghost remove-research-btn" data-id="${escapeHtml(entry.id)}" style="margin-top:8px;">기록 삭제</button>
      </div>
    `).join("");
    historyEl.querySelectorAll(".remove-research-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        post.researchQueries = post.researchQueries.filter((q) => q.id !== btn.dataset.id);
        saveAndRefresh(post, true);
        renderResearchPanel(container, post);
      });
    });
  }

  container.querySelector("#btn-research-next").addEventListener("click", () => {
    advanceStage(post, "verify");
  });
}

// ============================================================
// 3단계: 사실 검증
// ============================================================
function renderVerifyPanel(container, post) {
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">검증할 핵심 주장 정리</h3>
          <p class="panel-desc">리서치에서 나온 핵심 사실/수치/법령을 항목으로 등록하고, 직접 재확인한 뒤 결과를 표시하세요.</p>
        </div>
        <div class="panel-tools">
          <button id="btn-ai-extract-claims" class="btn btn-secondary btn-small">AI로 주장 목록 추출</button>
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-bottom:14px;">
        <input id="verify-new-claim" class="field" placeholder="검증할 주장을 입력 (예: 이의신청 기한은 결정고지일로부터 30일이다)" />
        <button id="btn-add-claim" class="btn btn-primary" style="flex-shrink:0;">추가</button>
      </div>
      <div id="verify-list"></div>
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">검증 진행 현황</h3></div>
      <div id="verify-progress" class="hint"></div>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-verify-next" class="btn btn-primary">검증 완료 → 나의 노하우 입력으로 이동</button>
      </div>
    </div>
  `;

  function renderList() {
    const listEl = container.querySelector("#verify-list");
    if (post.verifyItems.length === 0) {
      listEl.innerHTML = `<div class="empty-column-hint">검증할 항목을 추가하세요.</div>`;
      return;
    }
    listEl.innerHTML = post.verifyItems.map((item) => `
      <div class="verify-row">
        <div>
          <div style="font-size:13.5px; margin-bottom:6px;">${escapeHtml(item.claim)}</div>
          <input class="field verify-note-input" data-id="${escapeHtml(item.id)}" placeholder="확인 메모 (출처, 근거 등)" value="${escapeHtml(item.note || "")}" style="font-size:12px; padding:6px 10px;" />
        </div>
        <div style="display:flex; flex-direction:column; gap:5px;">
          <select class="verify-status ${escapeHtml(item.status)}" data-id="${escapeHtml(item.id)}">
            <option value="unchecked" ${item.status === "unchecked" ? "selected" : ""}>미확인</option>
            <option value="ok" ${item.status === "ok" ? "selected" : ""}>✓ 확인됨</option>
            <option value="fail" ${item.status === "fail" ? "selected" : ""}>✗ 오류발견</option>
            <option value="excluded" ${item.status === "excluded" ? "selected" : ""}>본문에서 제외</option>
          </select>
          <button class="btn btn-small btn-danger-ghost remove-claim-btn" data-id="${escapeHtml(item.id)}">삭제</button>
        </div>
      </div>
    `).join("");

    listEl.querySelectorAll(".verify-status").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const item = post.verifyItems.find((i) => i.id === sel.dataset.id);
        item.status = e.target.value;
        sel.className = "verify-status " + item.status;
        saveAndRefresh(post, true);
        updateProgress();
      });
    });
    listEl.querySelectorAll(".verify-note-input").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const item = post.verifyItems.find((i) => i.id === inp.dataset.id);
        item.note = e.target.value;
        saveAndRefreshDebounced(post);
      });
    });
    listEl.querySelectorAll(".remove-claim-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        post.verifyItems = post.verifyItems.filter((i) => i.id !== btn.dataset.id);
        saveAndRefresh(post, true);
        renderList();
        updateProgress();
      });
    });
  }

  function updateProgress() {
    const total = post.verifyItems.length;
    const ok = post.verifyItems.filter((i) => i.status === "ok").length;
    const fail = post.verifyItems.filter((i) => i.status === "fail").length;
    const excluded=post.verifyItems.filter(i=>i.status==="excluded").length;
    container.querySelector("#verify-progress").textContent =
      total === 0 ? "검증 항목이 없습니다." : `전체 ${total}건 중 확인됨 ${ok}건, 오류발견 ${fail}건, 제외 ${excluded}건, 미확인 ${total - ok - fail - excluded}건`;
  }

  container.querySelector("#btn-add-claim").addEventListener("click", () => {
    const input = container.querySelector("#verify-new-claim");
    const text = input.value.trim();
    if (!text) return;
    post.verifyItems.push({ id: uid(), claim: text, status: "unchecked", note: "" });
    saveAndRefresh(post, true);
    input.value = "";
    renderList();
    updateProgress();
  });

  container.querySelector("#btn-ai-extract-claims").addEventListener("click", async () => {
    const combinedResearch = post.researchQueries.map((q) => `[${q.query}]\n${q.result}`).join("\n\n");
    if (!combinedResearch.trim() && !post.researchNotes.trim()) {
      showToast("먼저 검색·리서치 단계에서 자료를 모아주세요.", "error");
      return;
    }
    const btn = container.querySelector("#btn-ai-extract-claims");
    btn.disabled = true;
    btn.textContent = "추출 중…";
    try {
      const system = `너는 팩트체커다. 주어진 리서치 자료에서 독자에게 영향을 줄 수 있는 핵심 사실, 수치, 법령, 절차를 담은 "검증이 필요한 주장" 목록을 뽑아라. 각 주장은 한 문장으로 간결하게 써라. 반드시 JSON 배열로만 응답하라: ["주장1", "주장2", ...]`;
      const userMsg = `리서치 자료:\n${combinedResearch}\n\n메모:\n${post.researchNotes}`;
      const raw = await callClaude([{ role: "user", content: userMsg }], system, 1200);
      const cleaned = raw.replace(/```json|```/g, "").trim();
      const claims = JSON.parse(cleaned);
      claims.forEach((c) => post.verifyItems.push({ id: uid(), claim: c, status: "unchecked", note: "" }));
      saveAndRefresh(post, true);
      renderList();
      updateProgress();
      showToast(claims.length + "개의 검증 항목을 추출했습니다.", "success");
    } catch (e) {
      showToast("추출 중 오류: " + e.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI로 주장 목록 추출";
    }
  });

  container.querySelector("#btn-verify-next").addEventListener("click", () => {
    advanceStage(post, "knowhow");
  });

  renderList();
  updateProgress();
}

// ============================================================
// 4단계: 나의 노하우
// ============================================================
function renderKnowhowPanel(container, post) {
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">이 글만의 차별점</h3>
          <p class="panel-desc">AI가 절대 쓸 수 없는 부분입니다. 실제로 처리한 사례, 현장에서 자주 받는 질문, 본인만의 의견이나 노하우를 적어주세요. 이 내용이 풍부할수록 "AI가 쓴 글"이 아니라 "전문가가 AI로 효율을 높인 글"이 됩니다.</p>
        </div>
      </div>
      <textarea id="knowhow-notes" class="field" style="min-height:220px;" placeholder="예: 실제로 이의신청을 처리하면서 민원인들이 가장 많이 오해하는 부분은...">${escapeHtml(post.knowhowNotes)}</textarea>
      <div class="hint" id="knowhow-charcount"></div>
    <div class="panel-tools"><select id="knowhow-asset" class="field" aria-label="지식 자산"><option value="">지식 자산 선택</option>${Store.allPosts().filter(p=>p.kind==='asset'&&!p.archivedAt).map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml(p.assetType+' · '+p.title)}</option>`).join("")}</select><button class="btn btn-secondary" id="btn-insert-asset">본문에 가져오기</button><button id="btn-knowhow-save-asset" class="btn btn-secondary">이 메모를 자산으로 저장</button></div>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-knowhow-next" class="btn btn-primary">노하우 정리 완료 → AI 초고 작성으로 이동</button>
      </div>
    </div>
  `;

  const textarea = container.querySelector("#knowhow-notes");
  function updateCount() {
    container.querySelector("#knowhow-charcount").textContent = `${textarea.value.length}자 입력됨`;
  }
  updateCount();
  textarea.addEventListener("input", (e) => {
    post.knowhowNotes = e.target.value;
    saveAndRefreshDebounced(post);
    updateCount();
  });

  container.querySelector("#btn-insert-asset").addEventListener("click",()=>{
    const asset=Store.getPost(container.querySelector("#knowhow-asset").value);if(!asset||asset.kind!=="asset")return;
    post.knowhowNotes += (post.knowhowNotes?"\n\n":"") + `[${asset.assetType}: ${asset.title}]\n${asset.assetContent}${asset.assetSource?"\n출처: "+asset.assetSource:""}`;
    textarea.value=post.knowhowNotes;saveAndRefresh(post,true);updateCount();
  });
  container.querySelector("#btn-knowhow-save-asset").addEventListener("click",()=>{
    if(!post.knowhowNotes.trim()){showToast("메모를 먼저 입력하세요.","error");return;}
    const title=prompt("지식 자산 제목",post.title||"나의 노하우");if(!title?.trim())return;
    Store.upsertPost({...emptyPost(),kind:"asset",title:title.trim(),project:post.project,assetType:"나의 경험",assetContent:post.knowhowNotes,assetSource:"출처 원고: "+(post.title||post.id)});showToast("지식 자산 저장을 요청했습니다.");
  });
  container.querySelector("#btn-knowhow-next").addEventListener("click", () => {
    if (post.knowhowNotes.trim().length < 30) {
      showToast("노하우/경험 내용이 너무 짧습니다. 조금 더 보강하는 것을 권장합니다.", "error");
    }
    advanceStage(post, "draft");
  });
}

// ============================================================
// 5단계: AI 초고
// ============================================================
function buildDefaultDraftPrompt(post) {
  const research = post.verifyItems.filter(i=>i.status==="ok"&&i.note).map(i=>i.note).join("\n");
  const verified = post.verifyItems.filter((i) => i.status === "ok" && i.note).map((i) => `- ${i.claim} (${i.note || "확인됨"})`).join("\n");
  const style={"블로그":"검색 의도에 맞는 명확한 소제목과 실용적 설명", "칼럼":"흐름 있는 논지와 필자 고유 관점, 근거 및 독자에게 남길 핵심 문장", "학술·연구":"객관적 학술 문체, 확인된 문헌·인용 및 근거의 한계 명시", "에세이":"경험과 성찰 중심의 자연스러운 서사", "도서 원고":"앞뒤 장과 이어지는 구성과 핵심 메시지", "강의·교재":"학습목표, 개념, 사례, 실습 및 정리", "코칭 프로그램":"대상, 목표, 회기별 활동, 코칭 질문 및 평가"}[post.contentType]||"독자와 목적에 적합한 구성";
  return `다음 정보를 바탕으로 ${post.contentType} 초고를 작성해줘.
[프로젝트] ${post.project||"미분류"}
[독자] ${post.audience||"일반 독자"}
[글의 구성] ${style}

[주제]
${post.ideaChosen}

[검증된 사실/자료]
${verified || "(없음)"}

[확인된 근거의 출처 메모]
${research || "(없음)"}

[글쓴이의 실제 경험/노하우 — 반드시 본문에 자연스럽게 녹여서 포함할 것]
${post.knowhowNotes}

[작성 지침]
- 글의 유형과 독자에게 맞는 구조와 문체로 작성
- 글쓴이의 실제 경험/노하우 부분은 일반론이 아니라 구체적인 사례처럼 자연스럽게 통합
- 확인된 사실만 쓰고, 존재하지 않는 논문·사례·통계·인용을 생성하지 말 것. 검증되지 않은 사실은 [확인 필요] 표시; 제외된 주장은 쓰지 말 것.
- 표나 체크리스트를 활용해 정보를 구조화
- 별도 분량 지시가 없으면 1500~2500자 내외
- 마크다운 형식으로 작성 (h2는 ##, h3는 ###)`;
}

function renderDraftPanel(container, post) {
  if (!post.draftPrompt) {
    post.draftPrompt = buildDefaultDraftPrompt(post);
  }
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">AI에게 보낼 프롬프트</h3>
          <p class="panel-desc">앞 단계의 내용을 모아 자동으로 채웠습니다. 자유롭게 수정한 뒤 초고를 생성하세요.</p>
        </div>
        <div class="panel-tools">
          <button id="btn-reset-prompt" class="btn btn-secondary btn-small">자동 채움으로 초기화</button>
        </div>
      </div>
      <textarea id="draft-prompt" class="field" style="min-height:260px; font-family:var(--mono); font-size:12.5px;">${escapeHtml(post.draftPrompt)}</textarea>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-generate-draft" class="btn btn-primary">초고 생성</button>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-head">
        <h3 class="panel-title">생성된 초고</h3>
      </div>
      <div id="draft-output" class="ai-output ${post.draftOutput ? "" : "hidden"}">${escapeHtml(post.draftOutput)}</div>
      <div class="meta-bar" id="draft-meta"></div>
    </div>

    ${post.draftHistory.length > 0 ? `
    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">이전 생성 기록 (${post.draftHistory.length}개)</h3></div>
      <div id="draft-history-list"></div>
    </div>
    ` : ""}

    <div class="panel-card">
      <div class="panel-tools">
        <button id="btn-draft-next" class="btn btn-primary" ${!post.draftOutput ? "disabled" : ""}>이 초고로 수정·보강 단계로 이동</button>
      </div>
    </div>
  `;

  container.querySelector("#draft-prompt").addEventListener("input", (e) => {
    post.draftPrompt = e.target.value;
    saveAndRefreshDebounced(post);
  });

  container.querySelector("#btn-reset-prompt").addEventListener("click", () => {
    post.draftPrompt = buildDefaultDraftPrompt(post);
    saveAndRefresh(post, true);
    renderDraftPanel(container, post);
  });

  function updateDraftMeta() {
    const metaEl = container.querySelector("#draft-meta");
    if (metaEl && post.draftOutput) {
      metaEl.textContent = `글자수: ${post.draftOutput.length}자 · 생성 기록 ${post.draftHistory.length}건`;
    }
  }
  updateDraftMeta();

  container.querySelector("#btn-generate-draft").addEventListener("click", async () => {
    const outputEl = container.querySelector("#draft-output");
    outputEl.classList.remove("hidden");
    outputEl.classList.add("loading");
    outputEl.textContent = "초고를 작성하는 중… (보통 10~30초 걸립니다)";
    const btn = container.querySelector("#btn-generate-draft");
    btn.disabled = true;
    try {
      const system = "너는 한국어 블로그 콘텐츠 전문 작가다. 사실에 근거하여 정확하고, 독자에게 실질적으로 도움이 되는 글을 쓴다. 과장하거나 확인되지 않은 정보를 단정적으로 쓰지 않는다.";
      const output = await callClaude([{ role: "user", content: post.draftPrompt }], system, 4096);
      outputEl.classList.remove("loading");
      outputEl.textContent = output;
      if (post.draftOutput) {
        post.draftHistory.push({ id: uid(), output: post.draftOutput, createdAt: nowISO() });
      }
      post.draftOutput = output;
      if (!post.editedContent) post.editedContent = output;
      saveAndRefresh(post, true);
      renderDraftPanel(container, post);
      showToast("초고가 생성되었습니다.", "success");
    } catch (e) {
      outputEl.classList.remove("loading");
      outputEl.textContent = "오류: " + e.message;
      showToast("초고 생성 중 오류: " + e.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  const historyListEl = container.querySelector("#draft-history-list");
  if (historyListEl) {
    historyListEl.innerHTML = post.draftHistory.slice().reverse().map((h) => `
      <div class="source-card">
        <div class="hint">${formatDate(h.createdAt)}</div>
        <div class="source-card-note" style="white-space:pre-wrap; max-height:120px; overflow-y:auto;">${escapeHtml(h.output.slice(0, 300))}${h.output.length > 300 ? "…" : ""}</div>
        <button class="btn btn-small btn-secondary restore-draft-btn" data-id="${escapeHtml(h.id)}" style="margin-top:8px;">이 버전으로 복원</button>
      </div>
    `).join("");
    historyListEl.querySelectorAll(".restore-draft-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hist = post.draftHistory.find((h) => h.id === btn.dataset.id);
        post.draftHistory.push({ id: uid(), output: post.draftOutput, createdAt: nowISO() });
        post.draftOutput = hist.output;
        saveAndRefresh(post, true);
        renderDraftPanel(container, post);
        showToast("이전 버전으로 복원했습니다.", "success");
      });
    });
  }

  container.querySelector("#btn-draft-next").addEventListener("click", () => {
    if(post.editedContent && post.editedContent!==post.draftOutput) {
      if(confirm("기존 편집본을 보존하고 선택한 초고를 편집 화면에 반영할까요? 취소하면 기존 편집본을 계속 사용합니다.")){saveRevision(post,"초고 교체 전");post.editedContent=post.draftOutput;}
    } else if(!post.editedContent) post.editedContent=post.draftOutput;
    advanceStage(post, "edit");
  });
}

// ============================================================
// 6단계: 수정·보강
// ============================================================
function saveRevision(post, reason) {
  if(!post.editedContent.trim()) return;
  post.editHistory.push({id:uid(),text:post.editedContent,reason,createdAt:nowISO()});
}
function renderEditPanel(container, post) {
  if (!post.editedContent && post.draftOutput) post.editedContent = post.draftOutput;
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">본문 직접 수정</h3>
          <p class="panel-desc">AI 초고를 자유롭게 고치세요. 문장을 다듬고, 어색한 부분을 손보고, 빠진 정보를 채워주세요.</p>
        </div>
        <div class="panel-tools">
          <button id="btn-save-version" class="btn btn-secondary btn-small">편집본 보존</button><button id="btn-ai-improve" class="btn btn-secondary btn-small">AI에게 다듬어달라고 요청</button>
        </div>
      </div>
      <textarea id="edited-content" class="field" style="min-height:420px; font-size:13.5px; line-height:1.8;">${escapeHtml(post.editedContent)}</textarea>
      <div class="meta-bar"><span id="edit-charcount"></span></div>
      <div id="edit-proposal" class="hidden proposal-panel"></div>
      <details><summary>편집 이력 (${post.editHistory.length}건)</summary><div id="edit-versions"></div></details>
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">수정 메모</h3></div>
      <textarea id="edit-notes" class="field" placeholder="이번 수정에서 보강한 점, 다음에 더 손볼 부분 등">${escapeHtml(post.editNotes)}</textarea>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-edit-next" class="btn btn-primary">수정 완료 → SEO·구조 점검으로 이동</button>
      </div>
    </div>
  `;

  const textarea = container.querySelector("#edited-content");
  function updateCount() {
    container.querySelector("#edit-charcount").textContent = `${textarea.value.length}자`;
  }
  updateCount();
  textarea.addEventListener("input", (e) => {
    post.editedContent = e.target.value;
    saveAndRefreshDebounced(post);
    updateCount();
  });

  container.querySelector("#edit-notes").addEventListener("input", (e) => {
    post.editNotes = e.target.value;
    saveAndRefreshDebounced(post);
  });

  const versions=container.querySelector("#edit-versions");
  for(const v of [...post.editHistory].reverse()){
    const item=document.createElement("div");item.className="source-card";
    item.innerHTML=`<div class="hint">${escapeHtml(v.reason||"편집본")} · ${formatDate(v.createdAt)}</div><details><summary>본문 보기</summary><pre class="version-content">${escapeHtml(v.text||"")}</pre></details><button class="btn btn-secondary btn-small">이 버전 복원</button>`;
    item.querySelector("button").onclick=()=>{if(!confirm("현재 본문을 보존한 뒤 이 버전으로 복원할까요?"))return;saveRevision(post,"복원 전");post.editedContent=v.text;saveAndRefresh(post,true);renderEditPanel(container,post);};versions.appendChild(item);
  }
  container.querySelector("#btn-save-version").onclick=()=>{saveRevision(post,"수동 보존");saveAndRefresh(post,true);renderEditPanel(container,post);showToast("편집본을 기록했습니다.");};
  container.querySelector("#btn-ai-improve").addEventListener("click", async () => {
    const instruction = prompt("AI에게 어떤 식으로 다듬어달라고 요청할까요? (예: 도입부를 더 흥미롭게, 문장을 더 간결하게)");
    if (!instruction) return;
    const btn = container.querySelector("#btn-ai-improve");
    btn.disabled = true;
    btn.textContent = "다듬는 중…";
    try {
      const system = "너는 한국어 글쓰기 편집자다. 사용자가 제공한 본문을 요청한 방향으로만 수정하고, 의미나 사실을 바꾸지 않는다. 결과는 수정된 본문 전체만 출력한다.";
      const inputText=post.editedContent;
      const userMsg = `요청: ${instruction}\n\n[원문]\n${inputText}`;
      const improved = await callClaude([{ role: "user", content: userMsg }], system, 4096);
      const proposal=container.querySelector("#edit-proposal");proposal.classList.remove("hidden");
      proposal.innerHTML=`<h3>AI 수정 제안</h3><div class="proposal-grid"><section><h4>AI 요청 당시 원고</h4><pre>${escapeHtml(inputText)}</pre></section><section><h4>수정 제안 (선택적으로 편집 가능)</h4><textarea class="field" id="proposal-text" rows="15">${escapeHtml(improved)}</textarea></section></div><div class="panel-tools"><button class="btn btn-primary" id="proposal-apply">수정안 채택</button><button class="btn btn-secondary" id="proposal-discard">폐기</button></div>`;
      proposal.querySelector("#proposal-apply").onclick=()=>{const latest=Store.getPost(post.id);if(!latest)return;if(latest.editedContent!==inputText&&!confirm("AI 요청 뒤 원고가 변경되었습니다. 현재 원고를 버전으로 보존한 뒤 이 수정안을 채택할까요?"))return;saveRevision(latest,"AI 수정 전");latest.editedContent=proposal.querySelector("#proposal-text").value;saveAndRefresh(latest,true);renderEditPanel(container,latest);};
      proposal.querySelector("#proposal-discard").onclick=()=>proposal.classList.add("hidden");showToast("원고를 변경하지 않았습니다. 비교 후 채택하세요.","success");
    } catch (e) {
      showToast("오류: " + e.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI에게 다듬어달라고 요청";
    }
  });

  container.querySelector("#btn-edit-next").addEventListener("click", () => {
    advanceStage(post, "seo");
  });
}

// ============================================================
// 7단계: SEO·구조
// ============================================================
function renderSeoPanel(container, post) {
  if (post.seoChecklist.length === 0) post.seoChecklist = defaultSeoChecklist();
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">검색 노출용 메타 정보</h3>
        </div>
        <div class="panel-tools">
          <button id="btn-ai-seo" class="btn btn-secondary btn-small">AI로 메타 정보 생성</button>
        </div>
      </div>
      <div class="field-group">
        <div class="field-label">SEO 제목</div>
        <input id="seo-title" class="field" value="${escapeHtml(post.seoTitle)}" placeholder="검색에 노출될 제목 (핵심 키워드 포함)" />
      </div>
      <div class="field-group">
        <div class="field-label">메타 설명</div>
        <textarea id="seo-desc" class="field" style="min-height:80px;" placeholder="검색 결과에 보일 1~2문장 요약">${escapeHtml(post.seoDescription)}</textarea>
      </div>
      <div class="field-group">
        <div class="field-label">핵심 키워드</div>
        <input id="seo-keywords" class="field" value="${escapeHtml(post.seoKeywords)}" placeholder="쉼표로 구분, 예: 개별주택가격, 이의신청, 용산구" />
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">구조 점검 체크리스트</h3></div>
      <div id="seo-checklist"></div>
      <div style="display:flex; gap:8px; margin-top:12px;">
        <input id="seo-new-item" class="field" placeholder="체크 항목 추가" />
        <button id="btn-add-seo-item" class="btn btn-secondary" style="flex-shrink:0;">추가</button>
      </div>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-seo-next" class="btn btn-primary">점검 완료 → 발행 준비로 이동</button>
      </div>
    </div>
  `;

  container.querySelector("#seo-title").addEventListener("input", (e) => { post.seoTitle = e.target.value; saveAndRefreshDebounced(post); });
  container.querySelector("#seo-desc").addEventListener("input", (e) => { post.seoDescription = e.target.value; saveAndRefreshDebounced(post); });
  container.querySelector("#seo-keywords").addEventListener("input", (e) => { post.seoKeywords = e.target.value; saveAndRefreshDebounced(post); });

  container.querySelector("#btn-ai-seo").addEventListener("click", async () => {
    const btn = container.querySelector("#btn-ai-seo");
    btn.disabled = true;
    btn.textContent = "생성 중…";
    try {
      const system = `다음 블로그 본문을 보고 SEO 제목(30자 내외), 메타 설명(80자 내외), 핵심 키워드(5개, 쉼표구분)를 만들어라. 반드시 JSON으로만 응답: {"title": "...", "description": "...", "keywords": "..."}`;
      const raw = await callClaude([{ role: "user", content: post.editedContent || post.draftOutput }], system, 600);
      const cleaned = raw.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      post.seoTitle = parsed.title || post.seoTitle;
      post.seoDescription = parsed.description || post.seoDescription;
      post.seoKeywords = parsed.keywords || post.seoKeywords;
      saveAndRefresh(post, true);
      renderSeoPanel(container, post);
      showToast("SEO 메타 정보를 생성했습니다.", "success");
    } catch (e) {
      showToast("오류: " + e.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "AI로 메타 정보 생성";
    }
  });

  function renderChecklist() {
    const el = container.querySelector("#seo-checklist");
    el.innerHTML = post.seoChecklist.map((item) => `
      <div class="checklist-item ${item.checked ? "checked" : ""}">
        <input type="checkbox" data-id="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} />
        <span class="checklist-text">${escapeHtml(item.text)}</span>
        <button class="checklist-remove" data-id="${escapeHtml(item.id)}">✕</button>
      </div>
    `).join("");
    el.querySelectorAll("input[type=checkbox]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        const item = post.seoChecklist.find((i) => i.id === cb.dataset.id);
        item.checked = e.target.checked;
        saveAndRefresh(post, true);
        renderChecklist();
      });
    });
    el.querySelectorAll(".checklist-remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        post.seoChecklist = post.seoChecklist.filter((i) => i.id !== btn.dataset.id);
        saveAndRefresh(post, true);
        renderChecklist();
      });
    });
  }
  renderChecklist();

  container.querySelector("#btn-add-seo-item").addEventListener("click", () => {
    const input = container.querySelector("#seo-new-item");
    if (!input.value.trim()) return;
    post.seoChecklist.push({ id: uid(), text: input.value.trim(), checked: false });
    saveAndRefresh(post, true);
    input.value = "";
    renderChecklist();
  });

  container.querySelector("#btn-seo-next").addEventListener("click", () => {
    advanceStage(post, "publish");
  });
}

// ============================================================
// 8단계: 발행 준비
// ============================================================
function renderPublishPanel(container, post) {
  if (post.publishChecklist.length === 0) post.publishChecklist = defaultPublishChecklist();
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">최종 점검 체크리스트</h3></div>
      <div id="publish-checklist" class="publish-box"></div>
      <div style="display:flex; gap:8px; margin-top:12px;">
        <input id="publish-new-item" class="field" placeholder="체크 항목 추가" />
        <button id="btn-add-publish-item" class="btn btn-secondary" style="flex-shrink:0;">추가</button>
      </div>
    </div>

    <div class="panel-card">
      <div class="field-group">
        <div class="field-label">발행 플랫폼</div>
        <input id="publish-platform" class="field" value="${escapeHtml(post.publishPlatform)}" placeholder="예: 티스토리, 네이버블로그" />
      </div>
      <div class="field-group">
        <div class="field-label">발행 URL (발행 후 입력)</div>
        <input id="publish-url" class="field" value="${escapeHtml(post.publishUrl)}" placeholder="https://..." />
      </div>
      <div class="field-group">
        <div class="field-label">최종 본문 (복사해서 플랫폼에 붙여넣기)</div>
        <textarea id="publish-final-content" class="field" style="min-height:300px;">${escapeHtml(post.editedContent)}</textarea>
        <button id="btn-copy-content" class="btn btn-secondary btn-small" style="margin-top:8px;">본문 클립보드로 복사</button>
      </div>
      <div class="panel-tools" style="margin-top:14px;">
        <button id="btn-export-markdown" class="btn btn-secondary">원고 Markdown 저장</button><button id="btn-publish-next" class="btn btn-primary">발행 완료 처리</button>
      </div>
    </div>
  `;

  function renderChecklist() {
    const el = container.querySelector("#publish-checklist");
    el.innerHTML = post.publishChecklist.map((item) => `
      <div class="checklist-item ${item.checked ? "checked" : ""}">
        <input type="checkbox" data-id="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} />
        <span class="checklist-text">${escapeHtml(item.text)}</span>
        <button class="checklist-remove" data-id="${escapeHtml(item.id)}">✕</button>
      </div>
    `).join("");
    el.querySelectorAll("input[type=checkbox]").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        const item = post.publishChecklist.find((i) => i.id === cb.dataset.id);
        item.checked = e.target.checked;
        saveAndRefresh(post, true);
        renderChecklist();
      });
    });
    el.querySelectorAll(".checklist-remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        post.publishChecklist = post.publishChecklist.filter((i) => i.id !== btn.dataset.id);
        saveAndRefresh(post, true);
        renderChecklist();
      });
    });
  }
  renderChecklist();

  container.querySelector("#btn-add-publish-item").addEventListener("click", () => {
    const input = container.querySelector("#publish-new-item");
    if (!input.value.trim()) return;
    post.publishChecklist.push({ id: uid(), text: input.value.trim(), checked: false });
    saveAndRefresh(post, true);
    input.value = "";
    renderChecklist();
  });

  container.querySelector("#publish-platform").addEventListener("input", (e) => { post.publishPlatform = e.target.value; saveAndRefreshDebounced(post); });
  container.querySelector("#publish-url").addEventListener("input", (e) => { post.publishUrl = e.target.value; saveAndRefreshDebounced(post); });
  container.querySelector("#publish-final-content").addEventListener("input", (e) => { post.editedContent = e.target.value; saveAndRefreshDebounced(post); });

  container.querySelector("#btn-copy-content").addEventListener("click", () => {
    navigator.clipboard.writeText(post.editedContent).then(() => showToast("본문을 클립보드에 복사했습니다.", "success"));
  });

  container.querySelector("#btn-export-markdown").onclick=()=>downloadFile((post.title||"원고").replace(/[\\/:*?"<>|]/g,"_")+".md",post.editedContent,"text/markdown;charset=utf-8");
  container.querySelector("#btn-publish-next").addEventListener("click", () => {
    advanceStage(post, "done");
  });
}

// ============================================================
// 9단계: 발행 완료
// ============================================================
function renderDonePanel(container, post) {
  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-head">
        <div>
          <h3 class="panel-title">🎉 발행 완료</h3>
          <p class="panel-desc">발행일: ${formatDate(post.publishedAt) || "기록 없음"} · 플랫폼: ${escapeHtml(post.publishPlatform) || "미기록"}</p>
        </div>
      </div>
      ${post.publishUrl ? `<a href="${escapeHtml(safeUrl(post.publishUrl))}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">발행된 글 보기 ↗</a>` : ""}
    </div>

    <div class="panel-card">
      <div class="panel-head"><h3 class="panel-title">발행 후 회고 / 성과 메모</h3></div>
      <textarea id="notes-after" class="field" placeholder="조회수, 댓글 반응, 다음에 개선할 점 등을 자유롭게 기록하세요">${escapeHtml(post.notesAfter)}</textarea>
    </div>
  `;
  container.querySelector("#notes-after").addEventListener("input", (e) => {
    post.notesAfter = e.target.value;
    saveAndRefreshDebounced(post);
  });
}

// ============================================================
// 전역 이벤트 바인딩 & 초기화
// ============================================================
function initApp() {
  const el=id=>document.getElementById(id);
  const loginStatus=el("login-status");
  el("type-filter").innerHTML='<option value="">모든 유형</option>'+optionsFor(POST_TYPES);
  try {
    firebase.initializeApp(DEFAULT_FIREBASE_CONFIG);
    const auth=firebase.auth();
    auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).then(()=>{
      auth.onAuthStateChanged(async user=>{
        if(!user){Store.clearSession();el("app").classList.add("hidden");el("board").replaceChildren();el("stage-panels").replaceChildren();el("knowledge-list").replaceChildren();el("settings-modal").classList.add("hidden");el("login-view").classList.remove("hidden");return;}
        loginStatus.textContent="계정 및 저장소 확인 중...";
        try {await Store.login(user);el("login-password").value="";el("login-view").classList.add("hidden");el("app").classList.remove("hidden");showBoardView();}
        catch(e){loginStatus.textContent=e.message;await auth.signOut();}
      });
      el("login-form").onsubmit=async e=>{e.preventDefault();el("btn-login").disabled=true;try{await auth.signInWithEmailAndPassword(el("login-email").value.trim(),el("login-password").value);}catch{loginStatus.textContent="로그인 실패: 이메일, 비밀번호 또는 Firebase 설정을 확인하세요.";}finally{el("btn-login").disabled=false;}};
    }).catch(()=>{loginStatus.textContent="인증 세션 초기화 실패";});
    el("btn-logout").onclick=async()=>{if(Store.pending.size&&!confirm("아직 서버 저장을 확인하지 못한 내용이 로컬 복구용으로 남습니다. 로그아웃할까요?"))return;Store.persistRecovery();await auth.signOut();};
  }catch{loginStatus.textContent="Firebase 설정 또는 연결을 확인하세요.";}
  el("btn-knowledge").onclick=showKnowledgeView;
  el("btn-knowledge-back").onclick=showBoardView;
  el("asset-search").oninput=renderKnowledge;el("asset-archive-filter").onchange=renderKnowledge;
  el("btn-add-asset").onclick=()=>editAsset();
  el("btn-save-asset").onclick=saveAsset;
  el("btn-cancel-asset").onclick=()=>el("asset-editor").classList.add("hidden");
  for(const id of ["project-filter","type-filter","archive-filter"])el(id).onchange=renderBoard;
  for(const [id,key] of [["post-project","project"],["post-type","contentType"],["post-tags","tags"],["post-audience","audience"]])el(id).onchange=e=>{const post=Store.getPost(currentPostId);if(post){post[key]=e.target.value.trim();saveAndRefresh(post,true);renderBoard();}};
  el("btn-retry-sync").onclick=()=>Store.retry();
  el("btn-recover-local").onclick=async()=>{if(!Object.keys(Store.recovery).length){showToast("복구할 원고가 없습니다.");return;}if(!confirm("복구 자료를 가져오며, 기존 원고와 충돌하는 경우 별도 복구본을 만듭니다. 계속할까요?"))return;const records={...Store.recovery};const count=await Store.importRecords(records);Store.recovery={};localStorage.setItem(Store.localKey()+":legacy-reviewed","1");Store.persistRecovery();Store.refreshStatus();renderBoard();showToast(`${count}건 복구 저장 요청 · 서버 저장 상태를 확인하세요.`);};
  window.addEventListener("online",()=>Store.retry());window.addEventListener("beforeunload",e=>{if(Store.pending.size){Store.persistRecovery();e.preventDefault();e.returnValue="";}});

  document.getElementById("btn-new-post").addEventListener("click", createNewPost);
  document.getElementById("btn-back").addEventListener("click", showBoardView);

  document.getElementById("post-title-input").addEventListener("input", (e) => {
    const post = Store.getPost(currentPostId);
    if (!post) return;
    post.title = e.target.value;
    saveAndRefreshDebounced(post);
  });

  document.getElementById("post-stage-select").addEventListener("change", (e) => {
    const post = Store.getPost(currentPostId);
    if (!post) return;
    if(!advanceStage(post,e.target.value)) renderPostView();
  });

  document.getElementById("btn-delete-post").addEventListener("click", () => {
    if (!currentPostId) return;
    const post=Store.getPost(currentPostId);if(!post)return;
    if(confirm(post.archivedAt?"보관을 해제할까요?":"이 글을 보관함으로 이동할까요?")){Store.deletePost(currentPostId);showBoardView();showToast("보관 상태를 변경했습니다.");}
  });

  document.getElementById("search-box").addEventListener("input", (e) => {
    boardSearchTerm = e.target.value;
    renderBoard();
  });

  // 설정 모달
  document.getElementById("btn-settings").addEventListener("click", () => {
    document.getElementById("settings-modal").classList.remove("hidden");Store.refreshStatus();
    const day=new Date().toLocaleDateString("sv-SE"), usage=readLocal("writing_usage_"+Store.owner.uid)[day];el("usage-status").textContent=usage?`오늘 성공 ${usage.calls}건 · 입력 ${usage.input} / 출력 ${usage.output} 토큰 · 검색 ${usage.search}회 (현재 기기)`:"오늘 기록 없음 (현재 기기)";
  });
  document.getElementById("btn-close-settings").addEventListener("click", () => {
    document.getElementById("settings-modal").classList.add("hidden");
  });
  document.getElementById("settings-modal").addEventListener("click", (e) => {
    if (e.target.id === "settings-modal") e.target.classList.add("hidden");
  });

  el("btn-export-data").onclick=()=>downloadFile(`writing-studio-backup-${nowISO().slice(0,10)}.json`,JSON.stringify(makeBackup(),null,2));
  el("btn-import-data").onclick=()=>el("import-file-input").click();
  el("import-file-input").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";if(!file)return;
    try{const raw=JSON.parse(await file.text());const imported=parseBackup(raw);const recovered=raw.format?normalizeRecords(raw.recovery):{};const records={...imported};for(const record of Object.values(recovered)){const copy=makeRecoveryCopy(record);records[copy.id]=copy;}
      if(!confirm(`${Object.keys(records).length}건을 가져올까요? 기존 자료와 충돌하는 경우 별도 복구본을 만듭니다.`))return;
      const count=await Store.importRecords(records);renderBoard();showToast(`${count}건 저장 요청 · 동기화 상태를 확인하세요.`);
    }catch(err){showToast(err.message,"error");}
  };

  renderBoard();
}

document.addEventListener("DOMContentLoaded", initApp);
