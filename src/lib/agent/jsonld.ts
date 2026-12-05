import { CONTACT_EMAIL, GITHUB_URL } from "@/lib/content/agent-docs";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

/** Product terms that also appear on the home page. Search engines and agents read them as what the site is about. */
export const HOME_KEYWORDS = ["security flaws", "breach claims", "CISA KEV", "public evidence"];

/**
 * schema.org JSON-LD for the home page: who publishes the site (Organization), the site itself
 * (WebSite) and its public API (WebAPI). Only facts the site already states: no postal address,
 * because none is published yet.
 */
export function homeJsonLd() {
  const org = `${SITE_URL}/#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": org,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: SITE_DESCRIPTION,
        logo: `${SITE_URL}/opengraph-image`,
        email: CONTACT_EMAIL,
        founder: { "@type": "Person", name: "Jesse Pike" },
        sameAs: [GITHUB_URL],
        knowsAbout: HOME_KEYWORDS,
        contactPoint: [
          { "@type": "ContactPoint", contactType: "customer support", email: CONTACT_EMAIL, url: `${SITE_URL}/contact`, availableLanguage: ["en"] },
          { "@type": "ContactPoint", contactType: "corrections", email: CONTACT_EMAIL, url: `${SITE_URL}/corrections`, availableLanguage: ["en"] },
        ],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: SITE_DESCRIPTION,
        inLanguage: "en",
        keywords: HOME_KEYWORDS.join(", "),
        publisher: { "@id": org },
        isAccessibleForFree: true,
      },
      {
        "@type": "WebAPI",
        "@id": `${SITE_URL}/#api`,
        name: `${SITE_NAME} API`,
        description: "Free, read-only JSON API and MCP server: security flaws under attack, each on a five-rung evidence ladder with a verdict from published rules.",
        url: `${SITE_URL}/docs/api`,
        documentation: `${SITE_URL}/docs/api`,
        termsOfService: `${SITE_URL}/terms`,
        provider: { "@id": org },
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
        potentialAction: { "@type": "ConsumeAction", target: `${SITE_URL}/api/v1/events` },
        subjectOf: [
          { "@type": "CreativeWork", name: "OpenAPI 3.1 description", url: `${SITE_URL}/api/v1/openapi.json`, encodingFormat: "application/json" },
          { "@type": "CreativeWork", name: `${SITE_NAME} MCP server`, url: `${SITE_URL}/mcp` },
        ],
      },
    ],
  };
}

/** JSON for a script tag: escapes "<" so data can never close the tag. */
export const jsonLdScript = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
