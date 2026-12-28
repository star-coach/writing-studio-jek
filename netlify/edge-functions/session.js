import { authorizeOwner, json } from "../lib/owner.js";
export default async (request) => {
  if(request.method !== "GET") return json({error:"GET만 허용됩니다."},405);
  return (await authorizeOwner(request)) || json({authenticated:true});
};
export const config = {path:"/api/session"};
