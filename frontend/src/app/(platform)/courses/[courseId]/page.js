import CourseLearning from "@/components/courses/CourseLearning";
export const metadata={title:"Course overview",robots:{index:false,follow:false}};
export default async function Page({params,searchParams}){
  const {courseId}=await params;
  return <CourseLearning courseId={courseId} view="overview" initialPreview={(await searchParams)?.preview==="1"}/>;
}
