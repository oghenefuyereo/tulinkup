
// Import the authentication form used for login and registration.
import { AuthForm } from "@/components/AuthForm";

// Set the page title and description for the login page.
export const metadata = {
  title: "Login | TuLinkUp",
  description: "Log in to TuLinkUp to manage your learning journey.",
};

// Create the login page for TuLinkUp users.
export default async function LoginPage({searchParams}) {
  const query=await searchParams;
  const job = query?.job;
  const course=query?.course,post=query?.post;
  const next = typeof job === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job)
    ? "/jobs/" + job : typeof course==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(course) ? "/courses/"+course+(query.preview==="1"?"?preview=1#course-preview":"") : typeof post==="string"&&/^[1-9][0-9]{0,18}$/.test(post) ? "/shared/post/"+post : "";
  // Display the authentication form in login mode.
  return (
    <AuthForm mode="login" next={next} />
  );
}
