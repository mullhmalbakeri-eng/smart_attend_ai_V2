"use client";

import DynamicScanner from "@/components/DynamicScanner";

export default function QRDisplayPage() {
  // وضع الشاشة العامة: شعار واسم الشركة ورمز QR وساعة فقط (بلا إحصائيات/أسماء)
  return <DynamicScanner variant="screen" />;
}
