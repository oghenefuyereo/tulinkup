const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function courseProxyTarget(method,rawSegments,query) {
  const segments=rawSegments??[];
  if(!Array.isArray(segments)||segments.some(s=>typeof s!=="string"))return null;
  const [a,b]=segments;
  const n=segments.length;
  if(!(n===0&&["GET","POST"].includes(method)||
      n===1&&method==="PATCH"&&UUID.test(a)||
      n===2&&method==="PATCH"&&UUID.test(a)&&b==="status"))return null;
  const seen=new Set();
  for(const [key,value] of query.entries()){
    if(method!=="GET"||!["status","limit","offset"].includes(key)||seen.has(key)||value.length>12)return null;
    seen.add(key);
  }
  return "/api/courses"+(n?"/"+segments.join("/"):"")+(query.size?"?"+query.toString():"");
}
