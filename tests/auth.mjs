import assert from "node:assert/strict";
import { authorizeOwner } from "../netlify/lib/owner.js";
import claude from "../netlify/edge-functions/claude.js";
import search from "../netlify/edge-functions/search.js";
import session from "../netlify/edge-functions/session.js";
const env={FIREBASE_OWNER_UID:"owner-test",FIREBASE_WEB_API_KEY:"mock-key",ANTHROPIC_API_KEY:"mock-api"};
globalThis.Netlify={env:{get:k=>env[k]}};
let calls=0;
globalThis.fetch=async (url,opts)=>{
 if(url.startsWith("https://identitytoolkit.googleapis.com/")){
  const {idToken}=JSON.parse(opts.body);
  return idToken==="invalid"?new Response("{}",{status:401}):Response.json({users:[{localId:idToken==="owner-token"?"owner-test":"not-owner"}]});
 }
 calls++; const body=JSON.parse(opts.body);
 assert.equal(body.model,"claude-sonnet-4-6");assert(body.max_tokens<=4096);
 if(body.tools) assert.equal(body.tools[0].max_uses,5);
 return Response.json({content:[{type:"text",text:"test"}],usage:{input_tokens:1,output_tokens:1}});
};
const request=(token,body,method="POST")=>new Request("https://example.test/api",{method,headers:token?{Authorization:"Bearer "+token,"Content-Type":"application/json"}:{},...(method==="GET"?{}:{body:JSON.stringify(body??{})})});
assert.equal((await authorizeOwner(request(null))).status,401);
assert.equal((await authorizeOwner(request("other-token"))).status,403);
assert.equal((await authorizeOwner(request("invalid"))).status,401);
assert.equal(await authorizeOwner(request("owner-token")),null);
assert.equal((await session(request("owner-token",null,"GET"))).status,200);
assert.equal((await claude(request("other-token",{messages:[]}))).status,410);
assert.equal(calls,0);
assert.equal((await claude(request("owner-token",{messages:[{role:"user",content:"test"}],max_tokens:999999,model:"untrusted override"}))).status,410);
assert.equal((await search(request("owner-token",{query:"test"}))).status,410);
assert.equal(calls,0,"No vendor AI calls from either legacy path");
delete env.FIREBASE_OWNER_UID;
assert.equal((await session(request("owner-token",null,"GET"))).status,503);
console.log("PASS: owner validation, missing configuration, both vendor endpoints disabled with zero inference calls");
