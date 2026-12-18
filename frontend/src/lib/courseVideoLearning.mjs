export const SPEEDS=[0.5,0.75,1,1.25,1.5,1.75,2];
export function mergeRanges(previous,played,duration,ended=false){
 const limit=Math.ceil(Number(duration));
 if(!Number.isFinite(limit)||limit<1||limit>7200)return previous;
 const added=[];
 for(let i=0;i<played.length;i++){
  const s=Math.max(0,Math.floor(played.start(i)));
  const e=Math.min(limit,ended&&played.end(i)>=duration-0.25?limit:Math.floor(played.end(i)));
  if(e>s)added.push([s,e]);
 }
 const merged=[];
 for(const r of [...previous,...added].filter(r=>Array.isArray(r)&&r.length===2&&r.every(Number.isInteger)&&r[0]>=0&&r[1]<=limit&&r[0]<r[1]).sort((a,b)=>a[0]-b[0])){
  const last=merged.at(-1);
  if(last&&r[0]<=last[1])last[1]=Math.max(last[1],r[1]);else merged.push([...r]);
 }
 return merged;
}
export function resumePosition(position,duration){
 return Number.isFinite(position)&&Number.isFinite(duration)&&position>0&&position<duration-1?position:0;
}
