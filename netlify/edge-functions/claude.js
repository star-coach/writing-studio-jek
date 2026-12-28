import {authorizeOwner, json} from "../lib/owner.js";
export default async (request) => {
  if(request.method !== "POST") return json({error:"POST만 허용됩니다."},405);
  const denied=await authorizeOwner(request); if(denied)return denied;
  const apiKey=Netlify.env.get("ANTHROPIC_API_KEY");
  if(!apiKey)return json({error:"AI API 키가 서버에 설정되지 않았습니다."},503);
  let payload;
  try {payload=await request.json();} catch {return json({error:"잘못된 요청 본문입니다."},400);}
  const {messages,system,max_tokens}=payload||{};
  if(!Array.isArray(messages)||messages.length<1||messages.length>30||messages.some(m=>!m||!["user","assistant"].includes(m.role)||typeof m.content!=="string")||JSON.stringify(messages).length>100000||(system!=null&&(typeof system!=="string"||system.length>15000)))return json({error:"입력 범위를 확인하세요."},400);
  try {
    const body={model:"claude-sonnet-4-6",max_tokens:Math.max(1,Math.min(4096,Number.isInteger(max_tokens)?max_tokens:4096)),messages};
    if(system)body.system=system;
    const response=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json","x-api-key":apiKey,"anthropic-version":"2023-06-01"},body:JSON.stringify(body)});
    const data=await response.json();
    return response.ok?json(data):json({error:data.error?.message||"AI API 오류"},response.status);
  }catch{return json({error:"AI API 연결에 실패했습니다."},502);}
};
export const config={path:"/api/claude"};
