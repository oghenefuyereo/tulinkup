import {Employer} from "@/components/Recruitment";
export const metadata={title:"TuLinkUp for employers",referrer:"no-referrer",robots:{index:false}};
export default async function Page({searchParams}) {
  const register = (await searchParams)?.mode === "register";
  return <Employer key={register ? "register" : "login"} register={register} />;
}
