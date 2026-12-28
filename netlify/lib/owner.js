// Server-side single-owner authentication. No credentials or tokens are logged.
export const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
export const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers});
export async function authorizeOwner(request) {
  const uid = Netlify.env.get("FIREBASE_OWNER_UID");
  const key = Netlify.env.get("FIREBASE_WEB_API_KEY");
  if (!uid || !key) return json({error:"서버의 본인 인증 설정이 완료되지 않았습니다."},503);
  const token = request.headers.get("Authorization");
  if (!token || !/^Bearer [^\s]+$/.test(token) || token.length > 8192) return json({error:"로그인이 필요합니다."},401);
  try {
    const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+encodeURIComponent(key), {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:token.slice(7)})
    });
    if (!response.ok) return json({error:"로그인 세션을 확인할 수 없습니다."},401);
    const account = (await response.json()).users?.[0];
    if (!account || account.localId !== uid || account.disabled) return json({error:"승인된 사용자만 이용할 수 있습니다."},403);
    return null;
  } catch {
    return json({error:"인증 서버 연결에 실패했습니다."},503);
  }
}
