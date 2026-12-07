import type { MetadataRoute } from "next";

// PWA: manifest باسم الشركة، يبدأ من صفحة المسح، بلا أي تخزين offline لأي API
// (لا service worker هنا عمداً — البيانات تبقى شبكية دائماً).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "شركة الاتحاد",
    short_name: "الاتحاد",
    description: "Smart Attend AI - شركة الاتحاد",
    start_url: "/dashboard/scan",
    scope: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#2563eb",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
