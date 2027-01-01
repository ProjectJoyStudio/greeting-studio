import { publicTextDesign } from '@/components/card/PublicCardText';
import { layoutCardText, REF_WIDTH, refHeightFor } from '@/lib/text-fit/engine';
import type { PublicTextDesignRow } from '@/lib/public-catalog.functions';

/** Lossless composition at the original pixel dimensions, using the preview's layout engine. */
export async function composeCatalogImage(input: { url: string; text: string; designs: PublicTextDesignRow[]; lang: string; aspectRatio: string }): Promise<File> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = input.url;
  await image.decode();
  const { design, autoFit } = publicTextDesign(input.designs, input.lang);
  await document.fonts.load(`${design.fontWeight} ${design.fontSize}px "${design.fontFamily}"`, input.text || 'Aa');
  await document.fonts.ready;
  const refHeight = refHeightFor(input.aspectRatio);
  const fit = layoutCardText({ text: input.text, design, autoFit, refHeight });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  if (!canvas.width || !canvas.height) throw new Error('media_empty');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_unavailable');
  ctx.drawImage(image,0,0);
  ctx.scale(canvas.width / REF_WIDTH, canvas.height / refHeight);
  ctx.translate(fit.x + fit.width / 2, fit.y + fit.height / 2);
  ctx.rotate(design.rotation * Math.PI / 180);
  ctx.translate(-fit.width / 2, -fit.height / 2);
  if (fit.lines.length && design.backgroundOverlay > 0) {
    ctx.fillStyle = `rgba(0,0,0,${design.backgroundOverlay / 100})`;
    ctx.beginPath();
    ctx.roundRect(-16,-16,fit.width+32,fit.height+32,16);
    ctx.fill();
  }
  ctx.font = `${design.fontWeight} ${fit.fontSize}px "${design.fontFamily}", serif`;
  ctx.fillStyle = design.textColor;
  ctx.textAlign = design.alignment;
  ctx.textBaseline = 'alphabetic';
  if (design.textShadow) { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2; }
  const x = design.alignment === 'left' ? 0 : design.alignment === 'right' ? fit.width : fit.width / 2;
  const metrics = ctx.measureText('Mg');
  const ascent = metrics.fontBoundingBoxAscent ?? fit.fontSize * .8;
  const descent = metrics.fontBoundingBoxDescent ?? fit.fontSize * .2;
  const lineHeight = fit.fontSize * fit.lineHeight;
  fit.lines.forEach((line,i) => ctx.fillText(line,x,i*lineHeight+(lineHeight-ascent-descent)/2+ascent));
  const blob = await new Promise<Blob>((resolve,reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error('encode_failed')), 'image/png'));
  return new File([blob],'project-joy-card.png',{ type: 'image/png' });
}
