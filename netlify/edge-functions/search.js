// v3: intentionally disabled. No vendor API requests are made.
export default () => new Response(JSON.stringify({error:"이 기능은 ChatGPT 요청문 복사·원고 가져오기로 대체되었습니다."}),{status:410,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
export const config = {path:"/api/search"};
