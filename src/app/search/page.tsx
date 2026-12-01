import { redirect } from "next/navigation";

/** The agent now searches in the background for a trip (ADR-0005); old links go home. */
export default function SearchPage() {
  redirect("/");
}
