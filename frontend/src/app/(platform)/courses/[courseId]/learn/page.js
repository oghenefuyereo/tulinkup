import CourseLearning from "@/components/courses/CourseLearning";
export const metadata={title:"Course lesson",robots:{index:false,follow:false}};
export default async function Page({params}){
  const {courseId}=await params;
  return <CourseLearning courseId={courseId} view="study"/>;
}
