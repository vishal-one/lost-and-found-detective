"use client";

export interface CompressedImageResult {
  base64: string;
  dataUrl: string;
  mimeType: "image/webp" | "image/jpeg" | "image/png";
  byteSize: number;
  originalByteSize: number;
  width: number;
  height: number;
}

const TARGET_MAX_BYTES = 600 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Compresses an uploaded image File client-side into WebP format under 600 KB
 * by progressively scaling dimensions and WebP quality on an offscreen HTML5 Canvas.
 */
export async function compressImageToWebP(
  file: File,
  maxBytes: number = TARGET_MAX_BYTES,
): Promise<CompressedImageResult> {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new Error("Unsupported image format. Please upload JPEG, PNG, or WebP.");
  }

  const originalByteSize = file.size;
  const bitmap = await createImageBitmap(file);
  let targetWidth = bitmap.width;
  let targetHeight = bitmap.height;

  const maxInitialEdge = 1280;
  if (targetWidth > maxInitialEdge || targetHeight > maxInitialEdge) {
    const scale = maxInitialEdge / Math.max(targetWidth, targetHeight);
    targetWidth = Math.max(1, Math.round(targetWidth * scale));
    targetHeight = Math.max(1, Math.round(targetHeight * scale));
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Canvas 2D context is unavailable in this browser.");
  }

  let bestBlob: Blob | null = null;
  let quality = 0.84;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", quality),
    );

    if (blob) {
      bestBlob = blob;
      if (blob.size <= maxBytes) {
        break;
      }
    }

    if (quality > 0.45) {
      quality = Number((quality - 0.14).toFixed(2));
    } else {
      targetWidth = Math.max(320, Math.round(targetWidth * 0.78));
      targetHeight = Math.max(240, Math.round(targetHeight * 0.78));
    }
  }

  bitmap.close();

  if (!bestBlob) {
    throw new Error("Failed to compress uploaded image.");
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read compressed image."));
    reader.readAsDataURL(bestBlob);
  });

  const base64 = dataUrl.replace(/^data:image\/[a-z+]+;base64,/i, "");

  return {
    base64,
    dataUrl,
    mimeType: bestBlob.type === "image/webp" ? "image/webp" : "image/jpeg",
    byteSize: bestBlob.size,
    originalByteSize,
    width: targetWidth,
    height: targetHeight,
  };
}
