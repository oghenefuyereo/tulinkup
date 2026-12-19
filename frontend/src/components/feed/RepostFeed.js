"use client";
import {useAuth} from "@/context/AuthContext";
import {RepostCard} from "./CommunityPosts";
import useSavedPostStates from "./useSavedPostStates";
import {useReposts,useSharingStatuses,targetKey} from "./useRepostPresentation";
export default function RepostFeed(){
 const {user}=useAuth(),viewerId=String(user?.userId??user?.id??"");
 const feed=useReposts(Boolean(viewerId),viewerId);
 const states=useSharingStatuses(feed.items.map(i=>i.target),Boolean(viewerId),viewerId);
 const bookmarks=useSavedPostStates({viewerId,postIds:feed.items.filter(i=>i.target.kind==="post").map(i=>String(i.target.id)),enabled:Boolean(viewerId)});
 return <section className="space-y-3">
  <div className="flex items-center justify-between"><h2 className="text-lg font-bold text-[#173472]">Community reposts</h2><button className="btn-secondary" onClick={feed.refresh}>Refresh</button></div>
  {feed.error&&<p role="alert">{feed.error}</p>}
  {feed.items.map(item=>{const id=String(item.target.id);return <RepostCard key={item.id} item={item} sharingStatus={states[targetKey(item.target.kind,id)]} onChanged={feed.refresh}
   bookmark={item.target.kind==="post"?{enabled:bookmarks.enabled,saved:bookmarks.statuses[id],pending:Boolean(bookmarks.pending[id]),loading:bookmarks.loading&&!Object.hasOwn(bookmarks.statuses,id),error:bookmarks.errors[id],onToggle:()=>bookmarks.toggle(id)}:null}/>;})}
  {feed.loading&&<p role="status">Loading reposts…</p>}
  {!feed.loading&&!feed.error&&!feed.items.length&&<p className="panel p-4 text-sm">No visible reposts.</p>}
  {feed.more&&!feed.loading&&<button className="btn-secondary w-full" onClick={feed.next}>Load more</button>}
 </section>;
}
