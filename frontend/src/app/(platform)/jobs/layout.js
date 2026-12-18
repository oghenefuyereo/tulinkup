import {JobBrowseProvider} from "@/components/JobBrowseProvider";

export default function JobsLayout({children}){
  return <JobBrowseProvider>{children}</JobBrowseProvider>;
}
