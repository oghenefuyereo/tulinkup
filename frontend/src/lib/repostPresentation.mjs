export function postFromTarget(t){
 if(t?.kind!=="post"||typeof t.content!=="string"||!t.createdAt||!t.authorId||!t.visibility)return null;
 if(t.postType==="video"&&!t.video)return null;
 return {postId:String(t.id),authorId:String(t.authorId),authorName:t.author,createdAt:t.createdAt,editedAt:t.editedAt,
  postType:t.postType,title:t.title,subject:t.subject,resourceUrl:t.resourceUrl,questionStatus:t.questionStatus,
  acceptedAnswerId:t.acceptedAnswerId,content:t.content,visibility:t.visibility,video:t.video,isOwner:false};
}
export function mergeFeedRows(posts,reposts,postsMore,repostsMore){
 const rows=[...posts.map(post=>({key:"post:"+post.postId,createdAt:post.createdAt,post})),...reposts.map(repost=>({key:"repost:"+repost.id,createdAt:repost.createdAt,repost}))];
 const boundaries=[];
 if(postsMore&&posts.length)boundaries.push(Date.parse(posts.at(-1).createdAt));
 if(repostsMore&&reposts.length)boundaries.push(Date.parse(reposts.at(-1).createdAt));
 const cutoff=boundaries.length?Math.max(...boundaries):-Infinity;
 return rows.filter(r=>Date.parse(r.createdAt)>=cutoff).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.key.localeCompare(a.key));
}
