/**
 * Compresses and resizes an uploaded image file in the browser using HTML5 Canvas
 * to stay strictly within Supabase / Vercel free-tier storage and egress limits.
 *
 * Target: max 800px width, WebP/JPEG compressed, hard cap 120 KB (~160KB base64).
 */

const MAX_BYTES = 120 * 1024; // 120 KB binary equivalent

const estimateDataUrlBytes = (dataUrl = '') => {
  const base64 = dataUrl.split(',')[1] || '';
  return Math.ceil((base64.length * 3) / 4);
};

export const compressQuizImage = (file) =>
  new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (PNG, JPG, or WebP).'));
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('Original image is over 8 MB. Please choose a smaller image.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or corrupted image file.'));
      img.onload = () => {
        const attempts = [
          { maxDim: 800, quality: 0.74, mime: 'image/webp' },
          { maxDim: 720, quality: 0.62, mime: 'image/webp' },
          { maxDim: 640, quality: 0.55, mime: 'image/jpeg' },
          { maxDim: 520, quality: 0.48, mime: 'image/jpeg' }
        ];

        for (const cfg of attempts) {
          let { width, height } = img;
          if (width > cfg.maxDim || height > cfg.maxDim) {
            const ratio = Math.min(cfg.maxDim / width, cfg.maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          let dataUrl = canvas.toDataURL(cfg.mime, cfg.quality);
          // Fallback if browser doesn't support image/webp encoding
          if (!dataUrl.startsWith(`data:${cfg.mime}`)) {
            dataUrl = canvas.toDataURL('image/jpeg', cfg.quality);
          }

          const sizeBytes = estimateDataUrlBytes(dataUrl);
          if (sizeBytes <= MAX_BYTES) {
            resolve({
              dataUrl,
              sizeKB: Math.max(1, Math.round(sizeBytes / 1024)),
              width,
              height
            });
            return;
          }
        }

        reject(
          new Error(
            'Image could not be compressed under 120 KB. Please crop or use a simpler diagram image.'
          )
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
