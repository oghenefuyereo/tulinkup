export function draftRequirements({info,deadline},now=Date.now()){
 const missing=[];
 if(!info.location?.trim())missing.push("a location");
 if(!info.pay?.trim())missing.push("compensation");
 if(!(info.description?.trim().length>=30))missing.push("a description of at least 30 characters");
 const end=Date.parse(deadline);
 if(!(end>now&&end<=now+180*86400000))missing.push("a future deadline within 180 days");
 return missing;
}
