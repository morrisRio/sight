import fs from "fs/promises";
import path from "path";
import { metaExiftool } from "./exiftoolPool";
import { updateCachedRating } from "./ratingsStore";

const RAW_EXTENSIONS = new Set([
  ".rw2",
  ".cr2",
  ".cr3",
  ".nef",
  ".arw",
  ".orf",
  ".raf",
  ".dng",
  ".srw",
  ".pef",
]);

function isRaw(filePath: string): boolean {
  return RAW_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function xmpSidecarPath(filePath: string): string {
  return filePath + ".xmp";
}

const XMP_TEMPLATE = (rating: number) =>
  `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmp:Rating="${rating}"/>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

export async function writeRating(
  filePath: string,
  rating: number
): Promise<void> {
  if (rating < 0 || rating > 5) {
    throw new Error(`Rating must be 0-5, got ${rating}`);
  }

  if (isRaw(filePath)) {
    await writeRawSidecarRating(filePath, rating);
  } else {
    await writeInFileRating(filePath, rating);
  }

  await updateCachedRating(filePath, rating);
}

async function writeInFileRating(
  filePath: string,
  rating: number
): Promise<void> {
  await metaExiftool.write(filePath, { Rating: rating }, ["-overwrite_original"]);
}

async function writeRawSidecarRating(
  filePath: string,
  rating: number
): Promise<void> {
  const sidecar = xmpSidecarPath(filePath);

  try {
    await fs.access(sidecar);
    await metaExiftool.write(sidecar, { Rating: rating }, ["-overwrite_original"]);
  } catch {
    await fs.writeFile(sidecar, XMP_TEMPLATE(rating), "utf-8");
  }
}
