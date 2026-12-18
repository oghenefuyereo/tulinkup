
// Import the authentication form used for login and registration.
import { AuthForm } from "@/components/AuthForm";

// Set the page title and description for the login page.
export const metadata = {
  title: "Login | TuLinkUp",
  description: "Log in to TuLinkUp to manage your learning journey.",
};

// Create the login page for TuLinkUp users.
export default async function LoginPage({searchParams}) {
  const job = (await searchParams)?.job;
  const next = typeof job === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job)
    ? "/jobs/" + job : "";
  // Display the authentication form in login mode.
  return (
    <AuthForm mode="login" next={next} />
  );
}
