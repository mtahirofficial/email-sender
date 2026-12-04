import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Sent",
  robots: { index: false, follow: false },
};

export default function SentPage() {
  redirect("/inbox");
}
