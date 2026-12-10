import type { MetadataRoute } from "next";

const SITE = "https://ppmsai.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/privacy", "/terms", "/refund"],
        disallow: ["/api/", "/login", "/license", "/setup", "/sub/", "/delete-account", "/account-closed", "/counselling-print", "/ipd-print"],
      },
      // AI answer engines may read the public pages.
      { userAgent: ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "PerplexityBot", "Google-Extended", "Applebot-Extended"], allow: ["/", "/llms.txt"], disallow: ["/api/", "/login", "/license"] },
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
