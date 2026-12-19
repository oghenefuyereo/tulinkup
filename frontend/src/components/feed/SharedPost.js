"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {sharingRequest} from "@/lib/contentSharing.mjs";
import {useAuth} from "@/context/AuthContext";
import {postFromTarget} from "@/lib/repostPresentation.mjs";
import {PostCard} from "./CommunityPosts";
import useSavedPostStates from "./useSavedPostStates";
import {useSharingStatuses,targetKey} from "./useRepostPresentation";
export default function SharedPost({id}){
 const {user,loading}=useAuth();
 const [state,setState]=useState(null),[refresh,setRefresh]=useState(0);
 const viewer=String(user?.userId??user?.id??"");
 const bookmarks=useSavedPostStates({viewerId:viewer,postIds:[String(id)],enabled:Boolean(viewer)});
 const statuses=useSharingStatuses([{kind:"post",id}],Boolean(viewer),viewer);
 useEffect(()=>{
  if(!viewer)return;
  const controller=new AbortController();
  sharingRequest({action:"target",kind:"post",id},controller.signal).then(data=>{if(!controller.signal.aborted)setState({id,viewer,data});}).catch(e=>{if(!controller.signal.aborted)setState({id,viewer,error:e.message});});
  return()=>controller.abort();
 },[id,viewer,refresh]);
 if(loading)return <p>Loading…</p>;
 if(!user)return <Link className="btn-primary" href={"/login?post="+encodeURIComponent(id)}>Sign in to view this community post</Link>;
 const current=state?.id===id&&state?.viewer===viewer?state:null;
 if(!current)return <p>Loading post…</p>;
 if(current.error)return <p role="alert">{current.error}</p>;
 const post=postFromTarget(current.data.target);
 if(!post)return <p role="alert">Post presentation is unavailable. Please try again later.</p>;
 const status=statuses[targetKey("post",id)];
 return <section className="space-y-3">
  <Link href="/" className="text-sm font-bold text-[#26469b]">← Learning Feed</Link>
  <PostCard post={post} educationalEnabled={true} onChanged={()=>setRefresh(v=>v+1)} sharingStatus={status===undefined?{...current.data.target,own:current.data.own,count:current.data.count}:status}
   bookmark={{enabled:bookmarks.enabled,saved:bookmarks.statuses[id],pending:Boolean(bookmarks.pending[id]),loading:bookmarks.loading&&!Object.hasOwn(bookmarks.statuses,id),error:bookmarks.errors[id],onToggle:()=>bookmarks.toggle(String(id))}}/>
 </section>;
}
