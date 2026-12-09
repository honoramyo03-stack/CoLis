import React, { useState } from 'react';
import { Camera, Image as ImageIcon, Loader2, Plus, Trash2, X } from 'lucide-react';
import { EntityPhoto } from '../types/logistics';
import { compressImageFile } from '../utils/imageCompress';

export interface PendingPhotoItem {
  tempId: string;
  dataUrl: string;
  fileName: string;
}

interface MultiPhotoUploaderProps {
  label?: string;
  existingPhotos: EntityPhoto[];
  pendingPhotos: PendingPhotoItem[];
  removedExistingIds: string[];
  loading?: boolean;
  onAddPending: (items: PendingPhotoItem[]) => void;
  onRemovePending: (tempId: string) => void;
  onToggleRemoveExisting: (photoId: string) => void;
}

async function safeCompressForFirestore(file: File): Promise<string> {
  let dataUrl = await compressImageFile(file, 720, 0.72);
  if (dataUrl.length > 320000) {
    dataUrl = await compressImageFile(file, 520, 0.6);
  }
  if (dataUrl.length > 340000) {
    dataUrl = await compressImageFile(file, 400, 0.5);
  }
  return dataUrl;
}

export function MultiPhotoUploader({
  label = 'Photos (illimité, facultatif)',
  existingPhotos,
  pendingPhotos,
  removedExistingIds,
  loading = false,
  onAddPending,
  onRemovePending,
  onToggleRemoveExisting,
}: MultiPhotoUploaderProps) {
  const [compressing, setCompressing] = useState(false);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  const visibleExisting = existingPhotos.filter((p) => !removedExistingIds.includes(p.id));
  const totalCount = visibleExisting.length + pendingPhotos.length;

  const handleFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setCompressing(true);
    try {
      const results: PendingPhotoItem[] = [];
      for (const file of files) {
        try {
          const dataUrl = await safeCompressForFirestore(file);
          results.push({
            tempId: `TMP-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            dataUrl,
            fileName: file.name || 'photo.jpg',
          });
        } catch {
          // Skip unreadable file
        }
      }
      if (results.length > 0) {
        onAddPending(results);
      }
    } finally {
      setCompressing(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-slate-500" />
          <span>{label}</span>
          {totalCount > 0 && (
            <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 bg-emerald-50 text-emerald-800 rounded">
              {totalCount}
            </span>
          )}
        </label>

        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer min-h-[34px]">
          {compressing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Traitement...</span>
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              <span>Ajouter des photos</span>
            </>
          )}
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => void handleFilesChange(e)}
            className="sr-only"
          />
        </label>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Chargement des photos enregistrées...
        </div>
      ) : totalCount === 0 ? (
        <div className="border border-dashed border-slate-200 rounded-xl p-3 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <ImageIcon className="w-4 h-4 text-slate-400" />
          <span>Aucune photo ajoutée (facultatif — sélection multiple possible).</span>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
          {visibleExisting.map((photo) => (
            <div
              key={photo.id}
              className="relative group aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
            >
              <button
                type="button"
                onClick={() => setPreviewSrc(photo.dataUrl)}
                className="w-full h-full block"
                title={photo.fileName || 'Agrandir'}
              >
                <img
                  src={photo.dataUrl}
                  alt={photo.fileName || 'Photo enregistrée'}
                  className="w-full h-full object-cover"
                />
              </button>
              <button
                type="button"
                onClick={() => onToggleRemoveExisting(photo.id)}
                aria-label="Supprimer cette photo"
                className="absolute top-1 right-1 p-1 bg-slate-900/75 hover:bg-rose-600 text-white rounded-md transition-colors"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}

          {pendingPhotos.map((item) => (
            <div
              key={item.tempId}
              className="relative group aspect-square rounded-xl overflow-hidden border-2 border-emerald-400 bg-slate-100"
            >
              <button
                type="button"
                onClick={() => setPreviewSrc(item.dataUrl)}
                className="w-full h-full block"
                title={item.fileName}
              >
                <img
                  src={item.dataUrl}
                  alt={item.fileName}
                  className="w-full h-full object-cover"
                />
              </button>
              <span className="absolute bottom-1 left-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-700 text-white rounded">
                Nouvelle
              </span>
              <button
                type="button"
                onClick={() => onRemovePending(item.tempId)}
                aria-label="Retirer cette photo"
                className="absolute top-1 right-1 p-1 bg-slate-900/75 hover:bg-rose-600 text-white rounded-md transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {previewSrc && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setPreviewSrc(null)}
        >
          <div className="relative max-w-2xl max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewSrc(null)}
              aria-label="Fermer l'aperçu"
              className="absolute -top-3 -right-3 p-2 bg-white text-slate-900 rounded-full shadow-lg"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewSrc}
              alt="Aperçu photo"
              className="max-w-full max-h-[82vh] rounded-xl object-contain bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
