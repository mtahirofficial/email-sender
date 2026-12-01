import { CONTACT_EMAIL, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

export function GET() {
  const markdown = `# ${SITE_NAME}\n\n${SITE_DESCRIPTION}\n\n## About\n\n${SITE_NAME} is an email sending service operated by LogicsArcade. Connect Gmail, Outlook, or SMTP to send a separate email to each recipient from your own address.\n\n## Key pages\n\n- [Home](${SITE_URL}/)\n- [About](${SITE_URL}/about)\n- [Contact](${SITE_URL}/contact)\n- [Blog](${SITE_URL}/blog)\n- [Privacy policy](${SITE_URL}/privacy)\n- [Terms of service](${SITE_URL}/terms)\n- [Full agent guide](${SITE_URL}/llms.txt)\n${CONTACT_EMAIL ? `\n## Contact\n\n- Email: [${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})\n` : ""}`;
  return new Response(markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
