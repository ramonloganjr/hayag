import { mkdir, readFile, writeFile } from 'node:fs/promises';
import subsetFont from 'subset-font';

/**
 * Builds the two web fonts the site ships. The published files split Latin and
 * the peso sign into separate 85–90 KB downloads. These merge what we need into
 * one small file per family. Run again only if a font package is updated.
 */
const from = 'node_modules/@fontsource-variable';
const LATIN = Array.from({ length: 0x7e - 0x20 + 1 }, (_, i) => String.fromCodePoint(0x20 + i)).join('');
const EXTRA = '\u00a0¡¢£§©«®°±·»¿×÷ÁÀÂÄÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝáàâäãåçéèêëíìîïñóòôöõúùûüýÿß–—‘’‚“”„•…‹›€™−≤≥';

await mkdir('src/assets/fonts', { recursive: true });
const build = async (out: string, file: string, text: string, variationAxes: Record<string, { min: number; max: number }>) => {
  const bytes = await subsetFont(await readFile(`${from}/${file}`), text, { targetFormat: 'woff2', variationAxes });
  await writeFile(`src/assets/fonts/${out}`, bytes);
  console.log(out, bytes.byteLength);
};
await build('archivo.woff2', 'archivo/files/archivo-latin-wdth-normal.woff2', LATIN + EXTRA, { wght: { min: 400, max: 720 }, wdth: { min: 84, max: 112 } });
await build('archivo-peso.woff2', 'archivo/files/archivo-latin-ext-wdth-normal.woff2', '₱āēīōūĀĒĪŌŪčšžłő', {
  wght: { min: 400, max: 720 },
  wdth: { min: 84, max: 112 },
});
await build('literata.woff2', 'literata/files/literata-latin-wght-normal.woff2', LATIN + EXTRA, { wght: { min: 400, max: 600 } });
