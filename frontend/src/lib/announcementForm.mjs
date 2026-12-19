export function announcementUrl(value,image=false){
 if(typeof value!=="string"||value.length>1000||/[\s\\\x00-\x1f\x7f]/.test(value)||/%(?:2f|5c|0[0-9a-f])/i.test(value))return null;
 if(value.startsWith("/")&&!value.startsWith("//"))return !image||/^\/images\/[\w./-]+\.(png|jpe?g|webp|gif|avif)$/i.test(value)?value:null;
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&u.hostname.includes(".")?u.href:null;}catch{return null;}
}
// Keep the preview, form and API proxy consistent while preserving the
// existing backend's strict validation and paired link/label invariant.
function invalid(message){throw Object.assign(new Error(message),{name:"AnnouncementValidationError"});}
function required(value,max,label){
 if(typeof value!=="string"||!value.trim())invalid(label+" is required.");
 if(value.length>max||value.includes("\0"))invalid(label+" must be at most "+max+" characters.");
 return value.trim();
}
function optional(value,max,label){
 if(value===null||value===undefined)return null;
 if(typeof value!=="string"||value.length>max||value.includes("\0"))invalid(label+" must be at most "+max+" characters.");
 return value.trim()||null;
}
function timestamp(value,label,allowLocal){
 const iso=typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value);
 const local=allowLocal&&typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value);
 if((!iso&&!local)||!Number.isFinite(Date.parse(value)))invalid("Choose a valid "+label+".");
 const d=new Date(value),normalized=d.toISOString();
 if(iso&&value!==normalized)invalid("Choose a valid "+label+".");
 if(local&&new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)!==value)invalid("Choose a valid "+label+".");
 return normalized;
}
export function normalizeAnnouncementBody(body,allowLocal=false){
 if(!["create","update"].includes(body?.action))return body;
 const title=required(body.title,150,"Title"),message=required(body.body,4000,"Message");
 if(!["everyone","student","tutor","institution"].includes(body.audience))invalid("Choose an audience.");
 const start=timestamp(body.starts_at,"publication date",allowLocal),end=body.ends_at?timestamp(body.ends_at,"expiration date",allowLocal):null;
 if(end&&end<=start)invalid("Expiration must be after the publication date.");
 const image=optional(body.image_url,1000,"Image URL"),destination=optional(body.action_url,1000,"Destination"),label=optional(body.action_label,60,"Action label");
 if(image&&(!announcementUrl(image,true)||announcementUrl(image,true).length>1000))invalid("Image URL must be a public HTTPS image or a valid /images/ file.");
 if(destination&&(!announcementUrl(destination)||announcementUrl(destination).length>1000))invalid("Destination must be a valid internal path (such as /courses) or HTTPS URL.");
 if(label&&!destination)invalid("Enter a destination for the action label, or clear the label.");
 return {...body,title,body:message,starts_at:start,ends_at:end,image_url:image,action_url:destination,action_label:destination?(label||"Learn more"):null};
}
export function buildAnnouncementBody(draft){
 return normalizeAnnouncementBody({
  action:draft.version===undefined?"create":"update",id:draft.id,...(draft.version===undefined?{}:{version:draft.version}),
  title:draft.title,body:draft.body,audience:draft.audience,image_url:draft.image_url,action_url:draft.action_url,action_label:draft.action_label,
  starts_at:draft.starts_at,ends_at:draft.ends_at,published:draft.published,pinned:draft.pinned,notify:draft.notify,
 },true);
}
