import Link from "next/link";
import {notFound} from "next/navigation";
import {publicPage,pageMetadata} from "@/lib/publicJobs";
import {validId} from "@/lib/jobLinks.mjs";
import {JobAccess} from "@/components/Recruitment";
import {CompanyIntro,RoleSummary,ShareJob} from "@/components/JobSharing";
export async function generateMetadata({params}){
 return pageMetadata(await publicPage("job",(await params).jobId));
}
export default async function JobPage({params}){
 const {jobId}=await params;
 if(!validId(jobId))notFound();
 const job=await publicPage("job",jobId);
 return <main className="space-y-4">
  <Link href="/jobs" className="font-semibold text-[#26469b]">← Jobs and internships</Link>
  {job&&<><RoleSummary job={job}/><ShareJob id={job.id} title={job.info.title+" at "+job.company.name}/></>}
  <JobAccess id={jobId} published={!!job}/>
  {job&&<section className="panel p-6"><CompanyIntro company={job.company}/></section>}
 </main>;
}
