import SharedPost from "@/components/feed/SharedPost";
export const metadata={title:"Shared community post | TuLinkUp",robots:{index:false,follow:false}};
export default async function Page({params}){
 const {postId}=await params;
 return <SharedPost id={postId}/>;
}
