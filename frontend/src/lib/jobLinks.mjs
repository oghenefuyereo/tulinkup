export const validId=id=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
export function jobPath(id,company=false){
 if(!validId(id))throw new Error("Invalid page");
 return (company?"/jobs/companies/":"/jobs/")+id;
}
export function shareLinks(origin,path,title){
 const url=new URL(path,origin);
 if(url.origin!==new URL(origin).origin||!/^https?:$/.test(url.protocol))throw new Error("Invalid link");
 const href=url.href;
 return {href,linkedin:"https://www.linkedin.com/sharing/share-offsite/?url="+encodeURIComponent(href),
 whatsapp:"https://wa.me/?text="+encodeURIComponent(title+" "+href)};
}
export const logoPath=company=>"/api/company-logo/"+company.id+"?v="+company.revision;
