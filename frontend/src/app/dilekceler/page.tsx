"use client";

import React, { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { DocumentLibraryView } from "@/components/DocumentLibraryView";

export default function DilekcelerPage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="p-8 text-sm text-slate-500">Yükleniyor...</div>}>
        <DocumentLibraryView
          libraryType="petition"
          heading="Dilekçe Arşivi"
          subtitle="Tüm ofis dilekçelerinde başlık, içerik veya her ikisi üzerinden tam metin arama ve tek tıkla UYAP .udf çıktısı"
        />
      </Suspense>
    </AppShell>
  );
}
