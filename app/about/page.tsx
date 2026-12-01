import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/marketing/SiteFooter";
import JsonLd from "@/components/JsonLd";
import { breadcrumbNode, graph, organizationNode, webPageNode, websiteNode } from "@/lib/jsonld";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/site";

const description = "Learn about Outbox, an email sending tool operated by LogicsArcade.";

export const metadata: Metadata = {
  title: "About",
  description,
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <>
      <JsonLd data={graph(
        organizationNode(),
        websiteNode(),
        webPageNode({ path: "/about", name: `About ${SITE_NAME}`, description, type: "AboutPage" }),
        breadcrumbNode([{ name: "Home", path: "/" }, { name: "About", path: "/about" }]),
      )} />
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6 sm:py-16">
        <h1 className="font-serif text-4xl text-ink sm:text-5xl">About {SITE_NAME}</h1>
        <div className="mt-6 space-y-5 text-lg leading-relaxed text-ink-soft">
          <p>{SITE_DESCRIPTION}</p>
          <p>{SITE_NAME} is operated by LogicsArcade, a software company.</p>
          <p>Connect Gmail, Outlook, or an SMTP mailbox to send separate messages from your own address. Each recipient receives an individual email, and you can review send history in your workspace.</p>
          <p>Read our <Link href="/contact" className="text-accent-deep underline underline-offset-2">contact details</Link>, <Link href="/privacy" className="text-accent-deep underline underline-offset-2">privacy policy</Link>, and <Link href="/terms" className="text-accent-deep underline underline-offset-2">terms of service</Link>.</p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
