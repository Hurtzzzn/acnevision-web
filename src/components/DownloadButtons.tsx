import { FileDown, ImageDown } from 'lucide-react';
import { COPY } from '@acnevision/shared';

const R = COPY.result;
const LINK_BUTTON = 'inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-label-md text-primary-600 hover:underline disabled:opacity-50';

/** "Unduh PDF" and "Unduh gambar" as quiet text buttons, the same on the result page and the history detail. */
export function DownloadButtons({ disabled, onPdf, onImage }: { disabled: boolean; onPdf: () => void; onImage: () => void }) {
  return (
    <>
      <button type="button" className={LINK_BUTTON} onClick={onPdf} disabled={disabled}>
        <FileDown className="h-4 w-4" aria-hidden /> {R.downloadPdf}
      </button>
      <button type="button" className={LINK_BUTTON} onClick={onImage} disabled={disabled}>
        <ImageDown className="h-4 w-4" aria-hidden /> {R.downloadImage}
      </button>
    </>
  );
}
