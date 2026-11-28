import type { MetadataRoute } from "next";
import { env } from "@/lib/env";

/** Halaman publik boleh diindeks; area akun, dashboard, dan API tidak. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/user", "/admin", "/finance", "/instructor", "/report", "/account", "/dashboard", "/certificates/", "/verify-email", "/reset-password"],
    },
    sitemap: `${env.appUrl}/sitemap.xml`,
    host: env.appUrl,
  };
}
