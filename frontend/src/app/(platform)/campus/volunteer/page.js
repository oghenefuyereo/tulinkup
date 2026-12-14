import { redirect } from "next/navigation";

export const metadata = {
  title: "Volunteer Peer Tutoring | TuLinkUp"
};

export default function CampusVolunteerPage() {
  redirect("/dashboard/student/volunteering");
}
