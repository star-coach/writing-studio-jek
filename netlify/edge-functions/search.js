import {authorizeOwner, json} from "../lib/owner.js";
export default async (request)=>{
  if(request.method!=="POST")return json({error:"POST만 허용됩니다."},405);
  const denied=await authorizeOwner(request);if(denied)return denied;
  const apiKey=Netlify.env.get("ANTHROPIC_API_KEY");
  if(!apiKey)return json({error:"AI API 키가 서버에 설정되지 않았습니다."},503);
  let payload;try{payload=await request.json();}catch{return json({error:"잘못된 요청 본문입니다."},400);}
  const {query,instruction}=payload||{};
  if(typeof query!=="string"||!query.trim()||query.length>3000||(instruction!=null&&(typeof instruction!=="string"||instruction.length>15000)))return json({error:"검색어 또는 지시문 범위를 확인하세요."},400);
  try {
    const body={model:"claude-sonnet-4-6",max_tokens:4096,messages:[{role:"user",content:instruction||"다음 주제의 최신 사실과 출처 URL을 한국어로 정리하세요: "+query}],tools:[{type:"web_search_20250305",name:"web_search",max_uses:5}]};
    const response=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json","x-api-key":apiKey,"anthropic-version":"2023-06-01"},body:JSON.stringify(body)});
    const data=await response.json();return response.ok?json(data):json({error:data.error?.message||"검색 API 오류"},response.status);
  }catch{return json({error:"검색 API 연결에 실패했습니다."},502);}
};
export const config={path:"/api/search"};
