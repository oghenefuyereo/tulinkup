import CourseBuilder from "@/components/courses/CourseBuilder";
export const metadata={title:"Course builder",robots:{index:false,follow:false}};
export default async function Page({params}){
  const {courseId}=await params;
  return <CourseBuilder courseId={courseId}/>;
}
