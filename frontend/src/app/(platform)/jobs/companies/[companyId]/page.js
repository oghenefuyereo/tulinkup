import Link from "next/link";
import {notFound} from "next/navigation";
import {publicPage,pageMetadata} from "@/lib/publicJobs";
import {jobPath} from "@/lib/jobLinks.mjs";
import {CompanyIntro,ShareJob,JobDeadline} from "@/components/JobSharing";
export async function generateMetadata({params}){
 return pageMetadata(await publicPage("company",(await params).companyId));
}
export default async function CompanyPage({params,searchParams}){
 const {companyId}=await params;
 const value=(await searchParams).page;
 const page=typeof value==="string"&&/^\d{1,4}$/.test(value)?Number(value):0;
 const data=await publicPage("company",companyId,page);
 if(!data)notFound();
 const {items,company,more}=data;
 return <main className="space-y-4 text-[#173472]">
  <Link className="font-semibold" href="/jobs">← Jobs and internships</Link>
  <section className="panel space-y-5 border-t-4 border-[#f5c518] p-6">
   <p className="text-sm font-bold text-[#26469b]">TuLinkUp Careers · Approved employer</p>
   <CompanyIntro company={company} linked={false}/>
   <ShareJob company id={company.id} title={company.name+" careers"}/>
  </section>
  <h2 className="text-2xl font-bold">Open positions</h2>
  {!items.length&&<p>No public openings on this page.</p>}
  {items.map(x=><Link key={x.id} href={jobPath(x.id)} className="panel block space-y-2 break-words p-5 hover:shadow-md">
   <h3 className="text-xl font-bold text-[#26469b]">{x.title} ↗</h3>
   <p>{[x.kind,x.arrangement,x.location].filter(Boolean).join(" · ")}</p>
   <p>{x.pay}</p><p className="text-sm">Closes <JobDeadline value={x.deadline}/></p>
  </Link>)}
  <nav aria-label="Company openings" className="flex gap-3">{page>0&&<Link className="btn-secondary" href={"?page="+(page-1)}>Previous</Link>}{more&&<Link className="btn-secondary" href={"?page="+(page+1)}>Next</Link>}</nav>
 </main>;
}
