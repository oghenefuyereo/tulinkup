export function sharingLinks(origin,path,title){
 if(typeof path!=="string"||!path.startsWith("/")||path.startsWith("//")||path.includes("\\"))throw Error("Invalid link");
 const base=new URL(origin),url=new URL(path,base);
 if(url.origin!==base.origin||!["http:","https:"].includes(url.protocol))throw Error("Invalid link");
 const href=url.href,u=encodeURIComponent(href),t=encodeURIComponent(title||"TuLinkUp");
 return {href,whatsapp:"https://wa.me/?text="+t+"%20"+u,facebook:"https://www.facebook.com/sharer/sharer.php?u="+u,
  linkedin:"https://www.linkedin.com/sharing/share-offsite/?url="+u,x:"https://twitter.com/intent/tweet?url="+u+"&text="+t,
  telegram:"https://t.me/share/url?url="+u+"&text="+t,email:"mailto:?subject="+t+"&body="+u};
}
export async function sharingRequest(body,signal){
 const target=body.action==="target";
 const response=await fetch("/api/sharing"+(target?"?"+new URLSearchParams({kind:body.kind,id:body.id}):""),{
  method:target?"GET":"POST",cache:"no-store",signal,credentials:"same-origin",
  headers:{Accept:"application/json",...(target?{}:{"Content-Type":"application/json"})},
  ...(target?{}:{body:JSON.stringify(body)})
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data?.success)throw Object.assign(Error(data?.message||"Sharing unavailable."),{status:response.status});
 return data;
}
