import Link from "next/link";
import {notFound} from "next/navigation";
import {publicPage,pageMetadata} from "@/lib/publicJobs";
import {validId} from "@/lib/jobLinks.mjs";
import {JobAccess} from "@/components/Recruitment";
export async function generateMetadata({params}){
 return pageMetadata(await publicPage("job",(await params).jobId));
}
export default async function JobPage({params}){
 const {jobId}=await params;
 if(!validId(jobId))notFound();
 const job=await publicPage("job",jobId);
 return <main className="space-y-4">
  <Link href="/jobs" className="font-semibold text-[#26469b]">← Back to jobs</Link>
  <JobAccess id={jobId} published={!!job} job={job}/>
 </main>;
}
