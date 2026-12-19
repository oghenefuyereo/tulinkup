// The authenticated brand RPC returns normalized WebP bytes, not a public URL.
export function savedCompanyLogo(logo){
 if(typeof logo!=="string"||logo.length<20||logo.length>180000||logo.length%4!==0||!/^UklGR[A-Za-z0-9+/]*={0,2}$/.test(logo))return "";
 return "data:image/webp;base64,"+logo;
}
export function companyInitial(name){
 return String(name||"").trim().slice(0,1).toUpperCase()||"C";
}
