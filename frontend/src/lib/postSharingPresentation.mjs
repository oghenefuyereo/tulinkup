// Ownership is determined by immutable user IDs, never display names.
export function isOriginalPostAuthor(kind,authorId,viewerId,isOwner=false){
 return kind==="post"&&(isOwner===true||(authorId!=null&&viewerId!=null&&String(viewerId)!==""&&String(authorId)===String(viewerId)));
}
export function sharingControls({kind,authorId,viewerId,isOwner,signedIn,status}){
 const author=isOriginalPostAuthor(kind,authorId,viewerId,isOwner);
 if(status===null)return {canShare:false,canRepost:false,own:null};
 const own=author?null:status?.own??null;
 return {canShare:status?.canShare!==false,canRepost:!author&&signedIn&&kind!=="company"&&kind!=="preview"&&(status===undefined||Boolean(status?.canRepost||own)),own};
}
export function feedSharingFallback(items){
 const result={};
 for(const item of items){
  const t=item.target;
  if(!t)continue;
  const key=t.kind+":"+String(t.id);
  const own=item.viewerRepostId??(item.own===true?item.id:null);
  const previous=result[key];
  result[key]={canShare:t.canShare,canRepost:t.canRepost,own:own??previous?.own??null};
 }
 return result;
}
// An explicit status, including null (unavailable), overrides pagination fallback.
export function resolveSharingStatus(status,fallback){return status===undefined?fallback:status;}
export function statusFromTarget(data){return data?.target?{canShare:data.target.canShare,canRepost:data.target.canRepost,own:data.own??null,count:data.count}:undefined;}
export function statusSignature(status){return status==null?String(status):JSON.stringify([status.canShare,status.canRepost,status.own??null,status.count??null]);}
