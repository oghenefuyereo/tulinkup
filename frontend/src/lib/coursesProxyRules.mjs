const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function courseProxyTarget(method,rawSegments,query) {
  const segments=rawSegments??[];
  if(!Array.isArray(segments)||segments.some(s=>typeof s!=="string"))return null;
  const [a,b,c,d,e,f]=segments;
  const n=segments.length;
  const hasCourse=UUID.test(a??"");
  const workspace=n===0&&["GET","POST"].includes(method);
  const builder=hasCourse&&n===2&&b==="builder"&&method==="GET";
  const catalog=n===1&&a==="catalog"&&method==="GET";
  const learning=hasCourse&&(
    n===2&&(method==="GET"&&b==="overview"||method==="POST"&&["publication","enrol","study"].includes(b))||
    n===5&&method==="GET"&&b==="study"&&UUID.test(c)&&d==="media"&&UUID.test(e));
  const work=hasCourse&&method==="POST"&&b==="work"&&
    (n===2||n===5&&UUID.test(c)&&UUID.test(d)&&e==="pdf");
  const progress=method==="POST"&&(n===1&&["certificates","portfolio"].includes(a)||hasCourse&&n===2&&["complete","progress","session","gradebook","completion-policy","makeup","notices","discussion","marketplace","analytics","moderation","report"].includes(b));
  const promo=hasCourse&&n===4&&b==="marketplace"&&c==="video"&&UUID.test(d)&&method==="GET";
  const allowed=promo||progress||work||workspace||catalog||learning||
    hasCourse&&n===1&&method==="PATCH"||
    hasCourse&&n===2&&method==="PATCH"&&b==="status"||
    builder||hasCourse&&n===2&&method==="POST"&&b==="content"||
    hasCourse&&b==="lessons"&&UUID.test(c??"")&&(
      n===4&&method==="POST"&&["video","pdf","activity","submit-quiz"].includes(d)||
      n===6&&d==="media"&&UUID.test(e??"")&&(
        ["remove","learning"].includes(f)&&method==="POST"||f==="access"&&method==="GET"
      ));
  if(!allowed)return null;
  const seen=new Set();
  for(const [key,value] of query.entries()){
    if(method!=="GET"||seen.has(key))return null;
    if(catalog){
      if(!["view","q","level","offset"].includes(key)||value.length>(key==="q"?100:12))return null;
    }else if(builder){if(key!=="lessonId"||!UUID.test(value))return null;}
    else if(!(workspace&&["status","limit","offset"].includes(key)&&value.length<=12))return null;
    seen.add(key);
  }
  return "/api/courses"+(n?"/"+segments.join("/"):"")+(query.size?"?"+query.toString():"");
}
