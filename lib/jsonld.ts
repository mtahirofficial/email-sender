import { CONTACT_EMAIL, ORGANIZATION_TELEPHONE, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

export const ORG_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;

export function organizationNode() {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: "LogicsArcade",
    alternateName: SITE_NAME,
    url: "https://logicsarcade.com",
    email: CONTACT_EMAIL || "info@logicsarcade.com",
    sameAs: [
      "https://logicsarcade.com",
      "https://www.linkedin.com/company/logicsarcade",
      "https://facebook.com/logicsarcade",
      "https://apps.shopify.com/partners/logicsarcade",
    ],
    ...(ORGANIZATION_TELEPHONE ? { telephone: ORGANIZATION_TELEPHONE } : {}),
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      email: CONTACT_EMAIL || "info@logicsarcade.com",
      ...(ORGANIZATION_TELEPHONE ? { telephone: ORGANIZATION_TELEPHONE } : {}),
      url: `${SITE_URL}/contact`,
    },
  };
}

export function websiteNode() {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    url: SITE_URL,
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    inLanguage: "en",
    publisher: { "@id": ORG_ID },
  };
}

/** `path` is site-relative, e.g. "/blog". */
export function breadcrumbNode(items: { name: string; path: string }[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${SITE_URL}${item.path}`,
    })),
  };
}

export function webPageNode(opts: { path: string; name: string; description: string; type?: string }) {
  return {
    "@type": opts.type ?? "WebPage",
    "@id": `${SITE_URL}${opts.path}#webpage`,
    url: `${SITE_URL}${opts.path}`,
    name: opts.name,
    description: opts.description,
    isPartOf: { "@id": WEBSITE_ID },
    inLanguage: "en",
  };
}

export function graph(...nodes: object[]) {
  return { "@context": "https://schema.org", "@graph": nodes };
}
