import React, {useEffect, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {ChevronLeft, ChevronRight, ZoomIn, ZoomOut} from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface PdfCanvasPreviewProps {
  data: ArrayBuffer;
  fileName: string;
}

export const PdfCanvasPreview: React.FC<PdfCanvasPreviewProps> = ({
  data,
  fileName,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState('');

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setRenderError('');
    setPageNumber(1);

    const copy = data.slice(0);
    const task = pdfjsLib.getDocument({data: new Uint8Array(copy)});

    task.promise
      .then((doc) => {
        if (cancelled) {
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setRenderError(
            'Berkas PDF tidak dapat dirender langsung. Silakan gunakan tombol Unduh Dokumen di atas.',
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      task.destroy().catch(() => {});
    };
  }, [data]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({scale});
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({canvasContext: ctx, viewport, canvas});
        return renderTask.promise;
      })
      .catch((err) => {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          setRenderError('Gagal merender halaman PDF.');
        }
      });

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-96 text-sm text-slate-500">
        Memuat pratinjau PDF ({fileName})...
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="flex items-center justify-center h-80 p-6 text-center text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
        {renderError}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-slate-100 border-b border-slate-200 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Halaman sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono tabular-nums text-slate-700 px-1">
            Hal {pageNumber} / {numPages}
          </span>
          <button
            type="button"
            disabled={pageNumber >= numPages}
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Halaman berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            aria-label="Perkecil"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="font-mono tabular-nums text-slate-700 min-w-[48px] text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            aria-label="Perbesar"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Canvas Container */}
      <div className="flex-1 overflow-auto bg-slate-200/70 p-4 sm:p-6 flex justify-center items-start">
        <canvas
          ref={canvasRef}
          className="bg-white shadow-sm border border-slate-300 rounded"
        />
      </div>
    </div>
  );
};
