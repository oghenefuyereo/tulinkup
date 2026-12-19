export async function reviewAction(data){
 const res=await fetch("/api/reviews",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),cache:"no-store",signal:AbortSignal.timeout(25000)});
 const result=await res.json();
 if(!res.ok||result.success!==true)throw Error(result.message||"Review request failed.");
 return result;
}
export async function readReviews(id,offset){
 const res=await fetch("/api/reviews/tutor/"+encodeURIComponent(id)+"?offset="+offset,{cache:"no-store",signal:AbortSignal.timeout(25000)});
 const data=await res.json();
 if(!res.ok||data.success!==true||!Array.isArray(data.reviews))throw Error("Reviews temporarily unavailable.");
 return data;
}
