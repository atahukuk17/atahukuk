"use client";

import React, { Suspense, useState } from "react";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DocumentLibraryView } from "@/components/DocumentLibraryView";
import { AddSourceModal } from "@/components/AddSourceModal";

export default function KaynaklarPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [newlyAddedId, setNewlyAddedId] = useState<string | null>(null);

  return (
    <AppShell>
      <Suspense fallback={<div className="p-8 text-sm text-slate-500">Yükleniyor...</div>}>
        <DocumentLibraryView
          libraryType="source"
          heading="Hukuki Kaynak Kütüphanesi"
          subtitle="TCK, CMK, HMK kanunları (madde bazlı parçalanmış), doktrin kitapları, makaleler ve doğrulanmış emsal kararlar"
          refreshSignal={refreshSignal}
          forceSelectId={newlyAddedId}
          headerAction={
            <button
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0b1628] hover:bg-[#13233d] text-white text-xs font-semibold shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#c59b49]" />
              Kaynak Ekle (Dosya / Metin Yapıştır)
            </button>
          }
        />
      </Suspense>

      <AddSourceModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onAdded={(firstId) => {
          setRefreshSignal((n) => n + 1);
          if (firstId) setNewlyAddedId(firstId);
        }}
      />
    </AppShell>
  );
}
