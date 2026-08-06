export interface PdfPage {
  page: number;
  text: string;
}

export async function extractPdfPages(
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<PdfPage[]> {
  if (typeof window === "undefined") {
    return [];
  }

  const pdfjsLib = await import("pdfjs-dist");
  const PdfWorker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = PdfWorker;

  const buffer = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: buffer }).promise;
  const pages: PdfPage[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((it) => ("str" in it ? (it as { str: string }).str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length > 0) {
      pages.push({ page: i, text });
    }
    onProgress?.(i / doc.numPages);
  }
  return pages;
}