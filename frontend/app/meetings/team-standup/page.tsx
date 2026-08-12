import { redirect } from "next/navigation";

export default function LegacyTeamStandupPage() {
  redirect("/meetings");
}
