export async function partnershipRequest(operation,body){
  const response=await fetch("/api/institutions/"+operation,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body),credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(30000)});
  const data=await response.json();
  if(!response.ok||!data.success)throw Object.assign(new Error("Request unavailable"),{status:response.status});
  return data;
}
